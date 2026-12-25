(function (global) {
    'use strict';
    let sequence = 0;
    const number = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.min(value, 2100000000000) : 0;
    const nullableTime = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? number(value) : null;
    /** Only what the metrics know by name leaves this page: no addresses, titles or texts. */
    function safeReport(report) {
        const { SOURCES, TYPES, REASONS } = global.PlayerMetrics;
        const rows = (list, isKnown = () => true) => (Array.isArray(list) ? list : []).filter(row => SOURCES.has(row?.providerId) && isKnown(row));
        const counters = rows(report?.counters, row => TYPES.has(row.type) && REASONS.has(row.reason))
            .map(row => ({ providerId: row.providerId, type: row.type, reason: row.reason, count: number(row.count) }));
        const ttff = rows(report?.ttff, row => ['exact', 'approximate', 'unknown'].includes(row.quality)).map(row => {
            const isMeasured = row.quality !== 'unknown';
            return { providerId: row.providerId, quality: row.quality, count: number(row.count),
                meanMs: isMeasured ? number(row.meanMs) : null, maxMs: isMeasured ? number(row.maxMs) : null,
                measuredCount: isMeasured ? number(row.measuredCount) : 0,
                p50Ms: isMeasured ? nullableTime(row.p50Ms) : null, p95Ms: isMeasured ? nullableTime(row.p95Ms) : null,
                histogram: Array.from({ length: 11 }, (_, index) => (isMeasured ? number(row.histogram?.[index]) : 0)) };
        });
        const qoe = rows(report?.qoe).map(row => ({ providerId: row.providerId, sessions: number(row.sessions),
            stallCount: number(row.stallCount), rebufferMsTotal: number(row.rebufferMsTotal), rebufferMsMax: number(row.rebufferMsMax) }));
        return { schema: 1, retentionDays: 7, counters, ttff, qoe };
    }
    /** One row per source, the most used first. */
    function sourceRows({ counters, ttff, qoe }) {
        const rows = new Map();
        const rowOf = id => rows.get(id) || rows.set(id, { id, opened: 0, failed: 0, switched: 0, sessions: 0, pauses: 0, pausedMs: 0, firstMs: null, isRough: false }).get(id);
        const fields = { resolveOk: 'opened', resolveFail: 'failed', searchFail: 'failed', decodeFailed: 'failed', fallback: 'switched' };
        for (const { providerId, type, count } of counters) rowOf(providerId)[fields[type]] += count;
        for (const { providerId, quality, meanMs } of ttff) {
            const row = rowOf(providerId);
            if (quality === 'exact' || (quality === 'approximate' && row.firstMs === null)) Object.assign(row, { firstMs: meanMs, isRough: quality !== 'exact' });
        }
        for (const { providerId, sessions, stallCount, rebufferMsTotal } of qoe) Object.assign(rowOf(providerId), { sessions, pauses: stallCount, pausedMs: rebufferMsTotal });
        return [...rows.values()].sort((a, b) => b.opened - a.opened || b.sessions - a.sessions || b.failed + b.switched - a.failed - a.switched);
    }
    class PlayerDiagnosticsPanel {
        text(key, fallback, params = {}) { return global.PlayerLocale?.t(key, params, fallback) || fallback; }
        localize() {
            if (!this.dialog) return;
            const label = this.text('diagnostics', 'Диагностика');
            this.button.setAttribute('aria-label', label); this.button.title = label;
            this.dialog.querySelector('h2').textContent = this.text('diagnostics_title', 'Диагностика плеера');
            this.dialog.querySelector('.player-diagnostics-note').textContent = this.text('diagnostics_note', 'Как источники открывались за последние 7 дней. Числа хранятся только в этом браузере, в них нет названий фильмов и адресов.');
            this.copyButton.textContent = this.text('diagnostics_copy', 'Скопировать данные');
            this.resetButton.textContent = this.text('diagnostics_reset', 'Сбросить');
            this.closeButton.setAttribute('aria-label', this.text('close', 'Закрыть'));
            this.dialog.querySelector('summary').textContent = this.text('diagnostics_technical', 'Технические данные');
            if (this.report) this.renderSummary(this.report);
        }
        constructor({ host, playerHost, before, sourceName } = {}) {
            this.host = host;
            this.sourceName = sourceName;
            this.playerHost = playerHost;
            this.before = before;
            this.generation = 0;
            this.ensure();
            this.onOpen = () => { void this.open(); };
            global.addEventListener('movie-player-diagnostics', this.onOpen);
            this.onFrameMessage = event => this.handleFrameMessage(event);
            global.addEventListener('message', this.onFrameMessage);
            this.observer = new global.MutationObserver(() => this.syncTrigger());
            if (playerHost) this.observer.observe(playerHost, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
            this.syncTrigger();
        }
        syncTrigger() {
            if (!this.button || this.disposed) return;
            const frame = this.playerHost?.querySelector('iframe');
            if (frame !== this.frame?.element || frame?.src !== this.frame?.src) {
                this.frame?.element.removeEventListener('load', this.onFrameLoad);
                this.frame = null;
                if (frame) {
                    try {
                        const url = new URL(frame.src);
                        if (['https:', 'http:'].includes(url.protocol)) {
                            this.frame = { element: frame, src: frame.src, origin: url.origin };
                            this.onFrameLoad = () => this.queryFrameMenu();
                            frame.addEventListener('load', this.onFrameLoad);
                            this.queryFrameMenu();
                        }
                    } catch { /* Unsupported frames retain the header fallback. */ }
                }
            }
            this.button.hidden = Boolean(this.playerHost?.querySelector('.player-settings-button') || this.frame?.available);
        }
        queryFrameMenu() {
            if (!this.frame || this.disposed) return;
            this.frame.available = false;
            this.frame.requestId = ++sequence;
            this.button.hidden = false;
            this.frame.element.contentWindow?.postMessage({ type: 'PLAYER_DIAGNOSTICS_QUERY',
                requestId: this.frame.requestId }, this.frame.origin);
        }
        handleFrameMessage(event) {
            const frame = this.frame;
            if (this.disposed || !frame || !frame.element.isConnected || frame.element.src !== frame.src
                || event.source !== frame.element.contentWindow || event.origin !== frame.origin) return;
            if (event.data?.type === 'PLAYER_READY') this.queryFrameMenu();
            if (event.data?.requestId !== frame.requestId) return;
            if (event.data.type === 'PLAYER_DIAGNOSTICS_AVAILABLE') {
                frame.available = event.data.available === true;
                this.syncTrigger();
            } else if (event.data.type === 'PLAYER_DIAGNOSTICS_OPEN' && frame.available) {
                void this.open();
            }
        }
        ensure() {
            if (this.disposed || !this.host?.isConnected) return null;
            if (this.dialog?.isConnected) return this.dialog;
            const doc = this.host.ownerDocument;
            const button = doc.createElement('button');
            button.type = 'button'; button.className = 'modal-close player-diagnostics-trigger';
            button.innerHTML = '<svg data-icon="MORE" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M4 8.4A1.6 1.6 0 1 0 4 11.6A1.6 1.6 0 1 0 4 8.4ZM10 8.4A1.6 1.6 0 1 0 10 11.6A1.6 1.6 0 1 0 10 8.4ZM16 8.4A1.6 1.6 0 1 0 16 11.6A1.6 1.6 0 1 0 16 8.4Z"/></svg>';
            const dialog = doc.createElement('dialog');
            dialog.className = 'modal player-diagnostics-dialog';
            dialog.setAttribute('closedby', 'any');
            dialog.dataset.noFrost = ''; // The New Year frost stays off the player.
            const titleId = `playerDiagnosticsTitle${++sequence}`;
            dialog.setAttribute('aria-labelledby', titleId);
            dialog.innerHTML = `<header class="modal-header"><h2 class="modal-title" id="${titleId}"></h2><button type="button" class="modal-close" data-action="close">${global.Icons?.CLOSE || '×'}</button></header>
                <div class="modal-body"><p class="player-diagnostics-note"></p><div class="player-diagnostics-summary"></div>
                <details><summary class="disclosure-summary"></summary><pre class="player-diagnostics-report" tabindex="0"></pre></details></div>
                <footer class="modal-footer"><p class="player-diagnostics-status" role="status"></p><button type="button" class="btn" data-action="reset"></button><button type="button" class="btn" data-action="copy"></button></footer>`;
            this.button = button; this.dialog = dialog;
            this.summary = dialog.querySelector('.player-diagnostics-summary');
            this.output = dialog.querySelector('pre'); this.status = dialog.querySelector('[role="status"]');
            this.copyButton = dialog.querySelector('[data-action="copy"]');
            this.resetButton = dialog.querySelector('[data-action="reset"]');
            this.closeButton = dialog.querySelector('[data-action="close"]');
            this.localize();
            this.localeCleanup = global.PlayerLocale?.subscribe(() => this.localize());
            this.copyButton.disabled = true;
            button.addEventListener('click', () => this.open());
            this.closeButton.addEventListener('click', () => dialog.close());
            // Native dialog owns focus and Escape; do not let the page's modal
            // stack trap Tab or close the player underneath this top-layer dialog.
            dialog.addEventListener('keydown', event => {
                if (event.key === 'Tab' || event.key === 'Escape') event.stopPropagation();
            });
            dialog.addEventListener('close', () => {
                this.generation++;
                if (!this.disposed) {
                    const target = this.returnFocus?.isConnected && !this.returnFocus.closest('[hidden]')
                        ? this.returnFocus : this.playerHost?.querySelector('.player-settings-button') || this.button;
                    target?.focus();
                }
            });
            this.copyButton.addEventListener('click', () => this.copy());
            this.resetButton.addEventListener('click', () => this.reset());
            this.host.insertBefore(button, this.before || null); doc.body.appendChild(dialog);
            return dialog;
        }
        async open() {
            if (!this.ensure()) return;
            if (!this.dialog.open) {
                const doc = this.host.ownerDocument;
                this.returnFocus = doc.activeElement !== doc.body ? doc.activeElement : this.button;
                this.dialog.showModal();
            }
            this.closeButton.focus();
            await this.refresh();
        }
        async refresh() {
            const token = ++this.generation;
            this.copyButton.disabled = true; this.json = null; this.report = null;
            this.summary.replaceChildren();
            this.status.textContent = this.text('diagnostics_loading', 'Загрузка статистики…');
            try {
                if (!global.PlayerMetrics?.report) throw Error('UNAVAILABLE');
                const report = await global.PlayerMetrics.report();
                if (this.disposed || token !== this.generation) return;
                this.report = safeReport(report);
                this.renderSummary(this.report);
                this.json = JSON.stringify(this.report, null, 2);
                this.output.textContent = this.json; this.status.textContent = ''; this.copyButton.disabled = false;
            } catch {
                if (!this.disposed && token === this.generation) { this.output.textContent = ''; this.status.textContent = this.text('diagnostics_load_failed', 'Не удалось загрузить статистику.'); }
            }
        }
        renderSummary(report) {
            const doc = this.host.ownerDocument;
            const rows = sourceRows(report);
            const make = (tag, text = '', className = '') => Object.assign(doc.createElement(tag), { textContent: text, className });
            if (!rows.length) {
                this.summary.replaceChildren(make('p', this.text('diagnostics_empty', 'Пока пусто. Числа появятся после первого просмотра.')));
                return;
            }
            const seconds = ms => this.text('time_seconds', `${ms / 1000} с`, { count: global.Utils?.formatDecimal?.(ms / 1000) ?? (ms / 1000).toFixed(1) });
            const nameOf = id => (id === 'torrent' ? this.text('torrent', 'Торрент') : this.sourceName?.(id) || (id === 'unknown' ? this.text('diagnostics_other', 'Другой источник') : id));
            const line = (tag, cells) => {
                const row = make('tr');
                row.append(...cells.map((cell, index) => Object.assign(make(index ? tag : 'th', cell), { scope: tag === 'th' ? 'col' : index ? '' : 'row' })));
                return row;
            };
            const table = make('table');
            table.createTHead().append(line('th', [this.text('source', 'Источник'), this.text('diagnostics_opened', 'Открылся'), this.text('diagnostics_failed', 'Сбои'),
                this.text('diagnostics_switched', 'Сменён'), this.text('diagnostics_first_frame', 'Первый кадр'), this.text('diagnostics_stalls', 'Паузы на загрузку')]));
            table.createTBody().append(...rows.map(row => line('td', [nameOf(row.id), row.opened, row.failed, row.switched,
                row.firstMs === null ? '—' : `${row.isRough ? '≈ ' : ''}${seconds(row.firstMs)}`,
                !row.sessions ? '—' : row.pauses ? `${row.pauses} · ${seconds(row.pausedMs)}` : '0'])));
            const frame = make('div', '', 'player-diagnostics-table');
            frame.append(table);
            this.summary.replaceChildren(frame, ...(rows.some(row => row.firstMs === null || !row.sessions)
                ? [make('p', this.text('diagnostics_unmeasured', '«—» значит, что измерить не удалось: источник играет в собственном окне.'))] : []));
        }
        async copy() {
            if (this.disposed || !this.json) return;
            try {
                await global.navigator.clipboard.writeText(this.json);
                if (!this.disposed) this.status.textContent = this.text('diagnostics_copied', 'Скопировано.');
            } catch { if (!this.disposed) this.status.textContent = this.text('diagnostics_copy_failed', 'Не удалось скопировать. Выделите текст вручную.'); }
        }
        async reset() {
            if (this.disposed || this.resetButton.disabled) return;
            this.resetButton.disabled = true; this.copyButton.disabled = true;
            try {
                if (!global.PlayerMetrics?.reset || await global.PlayerMetrics.reset() !== true) throw Error('RESET_FAILED');
                if (!this.disposed) { await this.refresh(); if (!this.disposed && this.json) this.status.textContent = this.text('diagnostics_reset_done', 'Статистика сброшена.'); }
            } catch { if (!this.disposed) this.status.textContent = this.text('diagnostics_reset_failed', 'Не удалось сбросить статистику.'); }
            finally { if (!this.disposed) { this.resetButton.disabled = false; this.copyButton.disabled = !this.json; } }
        }
        destroy() {
            this.observer?.disconnect();
            this.frame?.element.removeEventListener('load', this.onFrameLoad);
            this.frame = null;
            global.removeEventListener('message', this.onFrameMessage);
            global.removeEventListener('movie-player-diagnostics', this.onOpen);
            this.localeCleanup?.();
            this.disposed = true; this.generation++;
            if (this.dialog?.open) this.dialog.close();
            this.dialog?.remove(); this.button?.remove(); this.json = null; this.report = null;
        }
    }
    global.PlayerDiagnosticsPanel = PlayerDiagnosticsPanel;
})(typeof window === 'undefined' ? globalThis : window);
