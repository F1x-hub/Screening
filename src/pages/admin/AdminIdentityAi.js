/**
 * «Проверка ID» AI judge in the admin page: the «ИИ-проверка» settings block, the
 * «Спросить ИИ» button on the current title, and a run over the visible queue.
 * The verdict comes from IdentityAiJudgeService; a link is saved on its own only
 * in a queue run, above the confidence threshold and after the type and year checks.
 * Extends AdminPanelManager (admin.js); loads after it and before DOMContentLoaded.
 */
(function () {
    'use strict';

    if (typeof AdminPanelManager === 'undefined' || typeof IdentityAiJudgeService === 'undefined') return;

    const proto = AdminPanelManager.prototype;
    const $ = (id) => document.getElementById(id);
    const STOP_CODES = new Set(['AI_KEY_MISSING', 'AI_KEY_REJECTED', 'AI_BALANCE_EMPTY', 'ADMIN_REQUIRED', 'AUTH_REQUIRED']);
    const VERDICT_LABELS = { match: 'Нашёл карточку', no_match: 'На Кинопоиске нет', uncertain: 'Не уверен' };
    const RUN_CONCURRENCY = 2;
    const RATE_LIMIT_PAUSE_MS = 20_000;

    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const percent = (value) => `${Math.round((Number(value) || 0) * 100)}%`;

    proto.getIdentityAi = function getIdentityAi() {
        if (!this.idMappingService && typeof IdMappingService !== 'undefined') this.idMappingService = new IdMappingService();
        if (!this.kinopoiskService && typeof KinopoiskService !== 'undefined') this.kinopoiskService = new KinopoiskService();
        if (!this.identityAiTmdb) {
            this.identityAiTmdb = (typeof window !== 'undefined' && window.firebaseManager?.getTMDBService?.())
                || (typeof TMDBService !== 'undefined' ? new TMDBService() : null);
        }
        if (!this.identityAi) {
            this.identityAi = new IdentityAiJudgeService({
                firebaseManager: typeof firebaseManager !== 'undefined' ? firebaseManager : null
            });
        }
        // The page creates some services lazily; hand the judge the current ones.
        this.identityAi.idMappingService = this.idMappingService;
        this.identityAi.kinopoiskService = this.kinopoiskService;
        this.identityAi.tmdbService = this.identityAiTmdb;
        return this.identityAi;
    };

    proto.initIdentityAi = function initIdentityAi() {
        if (this.identityAiReady || !$('identityAiPanel')) return;
        this.identityAiReady = true;
        const service = this.getIdentityAi();
        const modelSelect = $('identityAiModel');
        const thresholdSelect = $('identityAiThreshold');
        const autoAsk = $('identityAiAutoAsk');

        service.getSettings().then((settings) => {
            this.identityAiSettings = settings;
            this.ensureIdentityAiModelOption(settings.model);
            modelSelect.value = settings.model;
            thresholdSelect.value = String(settings.threshold);
            if (thresholdSelect.value !== String(settings.threshold)) thresholdSelect.value = '0.9';
            autoAsk.checked = settings.autoAsk;
        });
        this.renderIdentityAiUsage();

        const save = async (patch) => {
            this.identityAiSettings = await service.saveSettings(patch);
        };
        modelSelect.addEventListener('change', () => save({ model: modelSelect.value }));
        thresholdSelect.addEventListener('change', () => save({ threshold: Number(thresholdSelect.value) }));
        autoAsk.addEventListener('change', () => save({ autoAsk: autoAsk.checked }));
        // The model list costs nothing but a function call; fetch it once, on first use.
        modelSelect.addEventListener('focus', () => this.loadIdentityAiModels(), { once: true });
        modelSelect.addEventListener('pointerdown', () => this.loadIdentityAiModels(), { once: true });

        $('identityAiRunBtn')?.addEventListener('click', () => this.runIdentityAiQueue());
        $('identityAiStopBtn')?.addEventListener('click', () => {
            if (this.identityAiRun) this.identityAiRun.stopped = true;
            $('identityAiStopBtn').disabled = true;
        });
        $('identityAiResetUsageBtn')?.addEventListener('click', async () => {
            await service.resetUsage();
            this.renderIdentityAiUsage();
        });
    };

    proto.ensureIdentityAiModelOption = function ensureIdentityAiModelOption(model) {
        const select = $('identityAiModel');
        if (!select || !model) return;
        if (![...select.options].some((option) => option.value === model)) {
            select.append(new Option(model, model));
        }
    };

    proto.loadIdentityAiModels = async function loadIdentityAiModels() {
        if (this.identityAiModelsLoading) return;
        this.identityAiModelsLoading = true;
        const select = $('identityAiModel');
        try {
            const { models } = await this.getIdentityAi().listModels();
            const current = select.value;
            (models || []).forEach((model) => this.ensureIdentityAiModelOption(model));
            select.value = current;
        } catch (error) {
            this.identityAiModelsLoading = false;
            this.setIdentityAiStatus(`Список моделей недоступен: ${error.message}`);
        }
    };

    proto.setIdentityAiStatus = function setIdentityAiStatus(text) {
        const status = $('identityAiStatus');
        if (status) status.textContent = text;
    };

    proto.renderIdentityAiUsage = async function renderIdentityAiUsage() {
        const target = $('identityAiUsage');
        if (!target) return;
        const usage = await this.getIdentityAi().getUsage();
        if (!usage.requests) {
            target.textContent = 'Запросов к ИИ пока не было.';
            return;
        }
        const cost = IdentityAiJudgeService.estimateCostUsd(usage);
        const tokens = usage.promptTokens + usage.completionTokens;
        const since = usage.since ? ` с ${new Date(usage.since).toLocaleDateString('ru-RU')}` : '';
        target.textContent = `${usage.requests} запр.${since} · ${tokens.toLocaleString('ru-RU')} токенов · не больше $${cost < 0.01 ? cost.toFixed(4) : cost.toFixed(2)}`;
    };

    // ---------- one title ----------

    proto.attachIdentityAi = function attachIdentityAi(item, panel, context) {
        const row = panel.querySelector('.identity-task-row');
        const form = panel.querySelector('.identity-task-form');
        if (!row || !form) return;
        const askBtn = document.createElement('button');
        askBtn.type = 'button';
        askBtn.className = 'identity-task-find identity-task-ai';
        askBtn.textContent = 'Спросить ИИ';
        row.append(askBtn);

        const answer = document.createElement('div');
        answer.className = 'identity-ai-answer';
        answer.hidden = true;
        form.after(answer);

        if (item.aiNote?.verdict) {
            answer.hidden = false;
            answer.innerHTML = `<p class="identity-candidates-state">В прошлый раз ИИ: ${this.escapeHtml(verdictText(item.aiNote.verdict))}${item.aiNote.reason ? ` — ${this.escapeHtml(item.aiNote.reason)}` : ''}</p>`;
        }

        const ask = () => this.askIdentityAi(item, { ...context, askBtn, answer });
        askBtn.addEventListener('click', ask);
        // The panel re-renders after every queue reload; ask once per title, not per render.
        if (this.identityAiSettings?.autoAsk && !this.identityAiRun && this.identityAiAutoAskedKey !== item.key) {
            this.identityAiAutoAskedKey = item.key;
            ask();
        }
    };

    function verdictText(verdict) {
        return (VERDICT_LABELS[verdict] || verdict || '').toLowerCase();
    }

    proto.askIdentityAi = async function askIdentityAi(item, { input, verifyBtn, preview, askBtn, answer, title }) {
        const key = item.key;
        askBtn.disabled = true;
        askBtn.classList.add('btn--pending');
        askBtn.setAttribute('aria-busy', 'true');
        answer.hidden = false;
        answer.innerHTML = '<p class="identity-candidates-state">ИИ ищет на Кинопоиске и сравнивает…</p>';
        try {
            const result = await this.getIdentityAi().judge(item, { model: this.identityAiSettings?.model });
            if (this.selectedIdentityKey !== key || !answer.isConnected) return;
            this.renderIdentityAiUsage();
            this.renderIdentityAiAnswer(item, result, { input, verifyBtn, preview, answer, title });
        } catch (error) {
            if (!answer.isConnected) return;
            console.warn('[Admin] AI judge failed:', error);
            answer.innerHTML = `<p class="identity-candidates-state" data-tone="danger">${this.escapeHtml(error.message || 'ИИ-проверка не удалась')}</p>`;
        } finally {
            askBtn.disabled = false;
            askBtn.classList.remove('btn--pending');
            askBtn.removeAttribute('aria-busy');
        }
    };

    proto.renderIdentityAiAnswer = function renderIdentityAiAnswer(item, result, { input, verifyBtn, preview, answer, title }) {
        const tone = result.verdict === 'match' ? 'success' : result.verdict === 'no_match' ? 'warning' : 'neutral';
        const who = result.by === 'rules' ? 'без ИИ, по правилам' : this.escapeHtml(result.model || 'DeepSeek');
        const reasons = (result.reasons || []).map((reason) => `<li>${this.escapeHtml(reason)}</li>`).join('');
        answer.innerHTML = `
            <div class="identity-ai-verdict">
                <div class="identity-task-tags">
                    <span class="identity-tag" data-tone="${tone}">${VERDICT_LABELS[result.verdict] || this.escapeHtml(result.verdict)}</span>
                    <span class="identity-tag">Уверенность ${percent(result.confidence)}</span>
                    <span class="identity-tag">${who}</span>
                </div>
                ${reasons ? `<ul class="identity-ai-reasons">${reasons}</ul>` : ''}
            </div>
        `;

        if (result.verdict === 'match' && result.kpId) {
            input.value = String(result.kpId);
            this.inspectIdentityCandidate(item, input.value, { verifyBtn, preview });
            return;
        }

        if (result.verdict === 'no_match') {
            const snooze = document.createElement('button');
            snooze.type = 'button';
            snooze.className = 'identity-task-find';
            snooze.textContent = 'Отложить на 14 дней: нет на КП';
            snooze.addEventListener('click', async () => {
                snooze.disabled = true;
                try {
                    await this.idMappingService.snoozeUnmappedQueueItem(item.key, 14, 'no-kp-page');
                    Utils.showToast(`«${title}» отложен на 14 дней: ИИ не нашёл его на Кинопоиске`, 'success');
                    this.advanceIdentityTask();
                    await this.loadTmdbFallbacks();
                } catch (error) {
                    Utils.showToast(`Не удалось отложить тайтл: ${error.message}`, 'error');
                    snooze.disabled = false;
                }
            });
            answer.querySelector('.identity-ai-verdict').append(snooze);
        }

        // Unsure, or "not there" with candidates: let the admin pick one by hand.
        const candidates = result.candidates || [];
        if (result.verdict !== 'match' && candidates.length) {
            const list = document.createElement('div');
            list.className = 'identity-candidates';
            list.replaceChildren(...candidates.map((movie) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'identity-candidate';
                button.innerHTML = `
                    ${movie.poster ? `<img class="identity-candidate-poster" src="${this.escapeHtml(movie.poster)}" alt="" loading="lazy">` : '<span class="identity-candidate-poster" aria-hidden="true"></span>'}
                    <span class="identity-candidate-text">
                        <span class="identity-candidate-title">${this.escapeHtml(movie.name || 'Без названия')}${movie.year ? ` <span class="identity-candidate-year">${movie.year}</span>` : ''}</span>
                        <span class="identity-candidate-meta">KP ${movie.kpId}${movie.original ? ` · ${this.escapeHtml(movie.original)}` : ''}${movie.type ? ` · ${this.escapeHtml(movie.type)}` : ''}</span>
                    </span>
                    <span class="identity-candidate-pick">Проверить</span>
                `;
                button.querySelector('img')?.addEventListener('error', (event) => {
                    event.currentTarget.replaceWith(Object.assign(document.createElement('span'), { className: 'identity-candidate-poster' }));
                });
                button.addEventListener('click', () => {
                    input.value = String(movie.kpId);
                    this.inspectIdentityCandidate(item, input.value, { verifyBtn, preview });
                });
                return button;
            }));
            answer.append(list);
        }
    };

    // ---------- the whole visible queue ----------

    proto.runIdentityAiQueue = async function runIdentityAiQueue() {
        if (this.identityAiRun) return;
        const now = Date.now();
        const items = (this.identityQueueItems || []).filter((item) => !(item.snoozedUntil && now < item.snoozedUntil));
        if (!items.length) {
            Utils.showToast('В этой категории нечего проверять.', 'info');
            return;
        }
        const service = this.getIdentityAi();
        const settings = await service.getSettings();
        const threshold = settings.threshold;
        const message = threshold >= 1
            ? `ИИ разберёт ${items.length} тайтлов и оставит подсказки; сам ничего не сохранит. Каждый тайтл тратит 1–2 запроса Кинопоиска.`
            : `ИИ разберёт ${items.length} тайтлов. Связи с уверенностью от ${percent(threshold)} сохранятся сами, «нет на Кинопоиске» отложит тайтл на 14 дней, остальное останется вам с пометкой «ИИ?». Каждый тайтл тратит 1–2 запроса Кинопоиска.`;
        if (!(await ConfirmDialog.confirm({ title: 'Прогнать очередь через ИИ?', message, confirmLabel: 'Запустить' }))) return;

        const run = { stopped: false, done: 0, saved: 0, snoozed: 0, kept: 0, failed: 0, stopReason: '' };
        this.identityAiRun = run;
        const runBtn = $('identityAiRunBtn');
        const stopBtn = $('identityAiStopBtn');
        runBtn.hidden = true;
        stopBtn.hidden = false;
        stopBtn.disabled = false;
        const report = () => this.setIdentityAiStatus(
            `ИИ: ${run.done} из ${items.length} · связано ${run.saved} · отложено ${run.snoozed} · оставлено вам ${run.kept}${run.failed ? ` · ошибок ${run.failed}` : ''}`
        );
        report();

        const processItem = async (item) => {
            let result = null;
            for (let attempt = 0; attempt < 2 && !run.stopped; attempt += 1) {
                try {
                    result = await service.judge(item, { model: settings.model });
                    break;
                } catch (error) {
                    if (STOP_CODES.has(error.code)) {
                        run.stopped = true;
                        run.stopReason = error.message;
                        return;
                    }
                    if (error.code === 'AI_RATE_LIMITED' && attempt === 0) {
                        await wait(RATE_LIMIT_PAUSE_MS);
                        continue;
                    }
                    run.failed += 1;
                    return;
                }
            }
            if (!result) return;
            const action = IdentityAiJudgeService.decideAction(result, threshold);
            const reason = (result.reasons || [])[0] || '';
            try {
                if (action === 'save') {
                    const candidate = (result.candidates || []).find((entry) => entry.kpId === result.kpId) || {};
                    await this.idMappingService.setManualMapping(item.mediaType, item.tmdbId, result.kpId, {
                        title: candidate.name || '',
                        year: candidate.year || null,
                        kpType: candidate.type || undefined,
                        ai: { model: result.by === 'rules' ? 'rules' : result.model, confidence: result.confidence, reason }
                    });
                    run.saved += 1;
                } else if (action === 'snooze') {
                    await this.idMappingService.snoozeUnmappedQueueItem(item.key, 14, 'no-kp-page');
                    await this.idMappingService.annotateUnmappedQueueItem(item.key, { verdict: 'no_match', reason, model: result.model });
                    run.snoozed += 1;
                } else {
                    await this.idMappingService.annotateUnmappedQueueItem(item.key, {
                        verdict: result.verdict === 'match' ? 'uncertain' : result.verdict,
                        reason: result.verdict === 'match' ? `Уверенность ${percent(result.confidence)} ниже порога · ${reason}` : reason,
                        model: result.model
                    });
                    run.kept += 1;
                }
            } catch (error) {
                // A conflicting shared link and similar refusals leave the title to the admin.
                console.warn('[Admin] AI run could not apply a verdict:', error);
                await this.idMappingService.annotateUnmappedQueueItem(item.key, { verdict: 'uncertain', reason: error.message }).catch(() => {});
                run.failed += 1;
            }
        };

        try {
            let next = 0;
            const worker = async () => {
                while (!run.stopped && next < items.length) {
                    const item = items[next];
                    next += 1;
                    await processItem(item);
                    run.done += 1;
                    report();
                    if (run.done % 5 === 0) this.renderIdentityAiUsage();
                }
            };
            await Promise.all(Array.from({ length: Math.min(RUN_CONCURRENCY, items.length) }, worker));
        } finally {
            this.identityAiRun = null;
            runBtn.hidden = false;
            stopBtn.hidden = true;
            this.renderIdentityAiUsage();
            const summary = `связано ${run.saved}, отложено ${run.snoozed}, оставлено вам ${run.kept}${run.failed ? `, ошибок ${run.failed}` : ''}`;
            if (run.stopReason) {
                this.setIdentityAiStatus(`Остановлено: ${run.stopReason} Успели: ${summary}.`);
                Utils.showToast(run.stopReason, 'error');
            } else {
                this.setIdentityAiStatus(`${run.stopped ? 'Остановлено' : 'Готово'}: ${run.done} из ${items.length} · ${summary}.`);
                Utils.showToast(`ИИ-проверка: ${summary}`, 'success');
            }
            await this.loadTmdbFallbacks();
        }
    };
})();
