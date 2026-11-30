/**
 * «Проверка ID»: the automatic check and the per-title panels.
 * One queue holds two kinds of task (IdentityAiJudgeService.buildQueueTasks):
 *   - 'home': a TMDB title on Home without its Kinopoisk card;
 *   - 'ratings': a Kinopoisk film without an IMDb ID (its card cannot be filled from TMDB).
 * Opening the section runs the check over the tasks not looked at for a week: IDs the
 * catalogs already know, the title + year + type rule, then DeepSeek. Answers above the
 * confidence threshold are saved, titles missing from the other catalog are deferred,
 * and the rest stays for the admin with the check's best guess offered first.
 * Extends AdminPanelManager (admin.js); loads after it and before DOMContentLoaded.
 */
(function () {
    'use strict';

    if (typeof AdminPanelManager === 'undefined' || typeof IdentityAiJudgeService === 'undefined') return;

    const proto = AdminPanelManager.prototype;
    const $ = (id) => document.getElementById(id);
    const AI_OFF_CODES = new Set(['AI_KEY_MISSING', 'AI_KEY_REJECTED', 'AI_BALANCE_EMPTY']);
    const STOP_CODES = new Set(['ADMIN_REQUIRED', 'AUTH_REQUIRED']);
    const VERDICT_LABELS = {
        match: 'Нашёл',
        no_match: 'Не нашёл',
        no_imdb: 'На TMDB есть, IMDb нет',
        uncertain: 'Не уверен'
    };
    const BY_LABELS = { kp: 'по данным Кинопоиска', cascade: 'по внешним ID', rules: 'по названию, году и типу' };
    const RUN_CONCURRENCY = 2;
    const RATE_LIMIT_PAUSE_MS = 20_000;

    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const percent = (value) => `${Math.round((Number(value) || 0) * 100)}%`;

    proto.getIdentityAi = function getIdentityAi() {
        if (!this.idMappingService && typeof IdMappingService !== 'undefined') this.idMappingService = new IdMappingService();
        if (!this.kinopoiskService && typeof KinopoiskService !== 'undefined') this.kinopoiskService = new KinopoiskService();
        if (!this.tmdbFallbackService && typeof TmdbFallbackQueueService !== 'undefined') {
            this.tmdbFallbackService = new TmdbFallbackQueueService(typeof firebaseManager !== 'undefined' ? firebaseManager : null);
        }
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

    // ---------- settings block ----------

    proto.initIdentityAi = function initIdentityAi() {
        if (this.identityAiReady || !$('identityAiPanel')) return;
        this.identityAiReady = true;
        const service = this.getIdentityAi();
        const modelSelect = $('identityAiModel');
        const thresholdSelect = $('identityAiThreshold');
        const autoRun = $('identityAiAutoRun');

        this.identityAiSettingsReady = service.getSettings().then((settings) => {
            this.identityAiSettings = settings;
            this.ensureIdentityAiModelOption(settings.model);
            modelSelect.value = settings.model;
            thresholdSelect.value = String(settings.threshold);
            if (thresholdSelect.value !== String(settings.threshold)) thresholdSelect.value = '0.9';
            autoRun.checked = settings.autoRun;
            return settings;
        });
        this.renderIdentityAiUsage();

        const save = async (patch) => {
            this.identityAiSettings = await service.saveSettings(patch);
        };
        modelSelect.addEventListener('change', () => save({ model: modelSelect.value }));
        thresholdSelect.addEventListener('change', () => save({ threshold: Number(thresholdSelect.value) }));
        autoRun.addEventListener('change', async () => {
            await save({ autoRun: autoRun.checked });
            if (autoRun.checked) this.maybeStartIdentityAutoRun();
        });
        // The model list costs nothing but a function call; fetch it once, on first use.
        modelSelect.addEventListener('focus', () => this.loadIdentityAiModels(), { once: true });
        modelSelect.addEventListener('pointerdown', () => this.loadIdentityAiModels(), { once: true });

        $('identityAiRunBtn')?.addEventListener('click', () => this.runIdentityQueue({ manual: true }));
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
        target.textContent = `ИИ: ${usage.requests} запр.${since} · ${tokens.toLocaleString('ru-RU')} токенов · не больше $${cost < 0.01 ? cost.toFixed(4) : cost.toFixed(2)}`;
    };

    // ---------- the run ----------

    /** Opening «Проверка ID» starts the check once per page load, when it is switched on. */
    proto.maybeStartIdentityAutoRun = async function maybeStartIdentityAutoRun() {
        if (this.identityAutoRunStarted || this.identityAiRun) return;
        if (this.currentSection !== 'tmdb-fallbacks' || !Array.isArray(this.identityTasks)) return;
        const settings = await (this.identityAiSettingsReady || this.getIdentityAi().getSettings());
        if (!settings.autoRun || this.identityAutoRunStarted || this.identityAiRun) return;
        this.identityAutoRunStarted = true;
        this.runIdentityQueue({ manual: false });
    };

    /**
     * Saves what is sure, defers what the other catalog lacks, and notes the rest.
     * @returns {Promise<'saved'|'deferred'|'kept'>}
     */
    proto.applyIdentityResult = async function applyIdentityResult(task, result, threshold) {
        const action = IdentityAiJudgeService.decideAction(result, threshold);
        const reason = (result.reasons || [])[0] || '';
        const model = result.by === 'ai' ? result.model : result.by;
        const adminId = this.currentUser?.uid || 'admin';

        if (task.kind === 'ratings') {
            const kinopoiskId = task.kinopoiskId;
            // A film reported as «Unknown Title» gets its real name and year.
            if (result.facts && (IdentityAiJudgeService.isPlaceholderName(task.name) || !task.year)) {
                await this.tmdbFallbackService.updateFacts(kinopoiskId, result.facts).catch(() => {});
            }
            if (action === 'save') {
                await this.tmdbFallbackService.saveManualMapping(task, result.imdbId, adminId, {
                    tmdbId: result.tmdbId, via: result.by, confidence: result.confidence
                });
                return 'saved';
            }
            const note = { verdict: result.verdict, reason, model, suggestion: result.tmdbId || result.id || null };
            if (action === 'defer') {
                await this.tmdbFallbackService.deferItem(kinopoiskId, IdentityAiJudgeService.DEFER_DAYS.ratings, note);
                return 'deferred';
            }
            if (result.verdict === 'match') note.verdict = 'uncertain';
            if (result.verdict === 'match') note.reason = `Уверенность ${percent(result.confidence)} ниже порога · ${reason}`;
            await this.tmdbFallbackService.annotateItem(kinopoiskId, note);
            return 'kept';
        }

        if (action === 'save') {
            const candidate = (result.candidates || []).find((entry) => entry.id === result.id) || {};
            await this.idMappingService.setManualMapping(task.mediaType, task.tmdbId, result.id, {
                title: candidate.name || '',
                year: candidate.year || null,
                kpType: candidate.type || undefined,
                ai: { model, confidence: result.confidence, reason }
            });
            return 'saved';
        }
        if (action === 'defer') {
            await this.idMappingService.snoozeUnmappedQueueItem(task.key, IdentityAiJudgeService.DEFER_DAYS.home, 'no-kp-page');
            await this.idMappingService.annotateUnmappedQueueItem(task.key, { verdict: result.verdict, reason, model });
            return 'deferred';
        }
        await this.idMappingService.annotateUnmappedQueueItem(task.key, {
            verdict: result.verdict === 'match' ? 'uncertain' : result.verdict,
            reason: result.verdict === 'match' ? `Уверенность ${percent(result.confidence)} ниже порога · ${reason}` : reason,
            model,
            suggestion: result.id
        });
        return 'kept';
    };

    proto.runIdentityQueue = async function runIdentityQueue({ manual = false } = {}) {
        if (this.identityAiRun) return;
        const service = this.getIdentityAi();
        const settings = await service.getSettings();
        const now = Date.now();
        const open = (this.identityTasks || []).filter((task) => !task.deferred);
        const tasks = IdentityAiJudgeService.sortQueueTasks(manual ? open : open.filter((task) => IdentityAiJudgeService.isDue(task, now)));
        if (!tasks.length) {
            if (manual) Utils.showToast('Проверять нечего.', 'info');
            else if (open.length) this.setIdentityAiStatus(`Все ${open.length} ${this.pluralizeTask(open.length)} проверены за неделю; остались спорные.`);
            return;
        }
        if (manual) {
            const message = settings.threshold >= 1
                ? `Проверим ${tasks.length} ${this.pluralizeTask(tasks.length)} и оставим подсказки; сохранять ничего не будем.`
                : `Проверим ${tasks.length} ${this.pluralizeTask(tasks.length)}. Связи с уверенностью от ${percent(settings.threshold)} сохранятся, отсутствующие в другом каталоге отложатся, спорные останутся вам. Задача Главной тратит 1–3 запроса Кинопоиска, задача оценок — 1.`;
            if (!(await ConfirmDialog.confirm({ title: 'Разобрать очередь?', message, confirmLabel: 'Разобрать' }))) return;
        }

        const run = { stopped: false, aiOff: '', done: 0, saved: 0, deferred: 0, kept: 0, failed: 0, stopReason: '' };
        this.identityAiRun = run;
        const runBtn = $('identityAiRunBtn');
        const stopBtn = $('identityAiStopBtn');
        runBtn.hidden = true;
        stopBtn.hidden = false;
        stopBtn.disabled = false;
        const report = () => this.setIdentityAiStatus(
            `Проверка: ${run.done} из ${tasks.length} · связано ${run.saved} · отложено ${run.deferred} · вам ${run.kept}${run.failed ? ` · ошибок ${run.failed}` : ''}${run.aiOff ? ` · без ИИ: ${run.aiOff}` : ''}`
        );
        report();

        const resolve = async (task) => {
            for (let attempt = 0; attempt < 3 && !run.stopped; attempt += 1) {
                try {
                    return await service.resolveTask(task, { model: settings.model, useAi: !run.aiOff });
                } catch (error) {
                    if (STOP_CODES.has(error.code)) {
                        run.stopped = true;
                        run.stopReason = error.message;
                        return null;
                    }
                    // No key or no money: finish the run with the rules alone.
                    if (AI_OFF_CODES.has(error.code)) {
                        run.aiOff = error.message;
                        continue;
                    }
                    if (error.code === 'AI_RATE_LIMITED' && attempt === 0) {
                        await wait(RATE_LIMIT_PAUSE_MS);
                        continue;
                    }
                    console.warn('[Admin] Identity check failed:', task.key, error);
                    return null;
                }
            }
            return null;
        };

        try {
            let next = 0;
            const worker = async () => {
                while (!run.stopped && next < tasks.length) {
                    const task = tasks[next];
                    next += 1;
                    const result = await resolve(task);
                    if (result) {
                        try {
                            const outcome = await this.applyIdentityResult(task, result, settings.threshold);
                            run[outcome] += 1;
                        } catch (error) {
                            // A conflicting shared link and similar refusals stay with the admin.
                            console.warn('[Admin] Could not apply an identity answer:', task.key, error);
                            run.failed += 1;
                        }
                    } else if (!run.stopped) {
                        run.failed += 1;
                    }
                    run.done += 1;
                    report();
                    if (run.done % 5 === 0) this.renderIdentityAiUsage();
                }
            };
            await Promise.all(Array.from({ length: Math.min(RUN_CONCURRENCY, tasks.length) }, worker));
        } finally {
            this.identityAiRun = null;
            runBtn.hidden = false;
            stopBtn.hidden = true;
            this.renderIdentityAiUsage();
            const summary = `связано ${run.saved}, отложено ${run.deferred}, вам ${run.kept}${run.failed ? `, ошибок ${run.failed}` : ''}`;
            if (run.stopReason) {
                this.setIdentityAiStatus(`Остановлено: ${run.stopReason} Успели: ${summary}.`);
                Utils.showToast(run.stopReason, 'error');
            } else {
                this.setIdentityAiStatus(`${run.stopped ? 'Остановлено' : 'Готово'}: ${run.done} из ${tasks.length} · ${summary}.${run.aiOff ? ` ИИ не участвовал: ${run.aiOff}` : ''}`);
                if (manual || run.saved || run.deferred) Utils.showToast(`Проверка ID: ${summary}`, 'success');
            }
            await this.loadTmdbFallbacks();
        }
    };

    // ---------- answer rendering (both kinds) ----------

    proto.renderIdentityVerdict = function renderIdentityVerdict(result) {
        const tone = result.verdict === 'match' ? 'success' : result.verdict === 'uncertain' ? 'neutral' : 'warning';
        const who = result.by === 'ai' ? this.escapeHtml(result.model || 'DeepSeek') : (BY_LABELS[result.by] || 'по правилам');
        const reasons = (result.reasons || []).map((reason) => `<li>${this.escapeHtml(reason)}</li>`).join('');
        return `
            <div class="identity-ai-verdict">
                <div class="identity-task-tags">
                    <span class="identity-tag" data-tone="${tone}">${VERDICT_LABELS[result.verdict] || this.escapeHtml(result.verdict)}</span>
                    <span class="identity-tag">Уверенность ${percent(result.confidence)}</span>
                    <span class="identity-tag">${who}</span>
                </div>
                ${reasons ? `<ul class="identity-ai-reasons">${reasons}</ul>` : ''}
            </div>
        `;
    };

    proto.renderIdentityCandidateList = function renderIdentityCandidateList(candidates, { idLabel, onPick }) {
        const list = document.createElement('div');
        list.className = 'identity-candidates';
        list.replaceChildren(...candidates.map((movie) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'identity-candidate';
            button.innerHTML = `
                ${movie.poster ? `<img class="identity-candidate-poster" src="${this.escapeHtml(movie.poster)}" alt="" loading="lazy">` : '<span class="identity-candidate-poster" aria-hidden="true"></span>'}
                <span class="identity-candidate-text">
                    <span class="identity-candidate-title">${this.escapeHtml(movie.name || movie.original || 'Без названия')}${movie.year ? ` <span class="identity-candidate-year">${movie.year}</span>` : ''}</span>
                    <span class="identity-candidate-meta">${idLabel} ${movie.id}${movie.original && movie.original !== movie.name ? ` · ${this.escapeHtml(movie.original)}` : ''}${movie.type ? ` · ${this.escapeHtml(movie.type)}` : ''}</span>
                </span>
                <span class="identity-candidate-pick">Проверить</span>
            `;
            button.querySelector('img')?.addEventListener('error', (event) => {
                event.currentTarget.replaceWith(Object.assign(document.createElement('span'), { className: 'identity-candidate-poster' }));
            });
            button.addEventListener('click', () => onPick(movie));
            return button;
        }));
        return list;
    };

    proto.renderIdentityNote = function renderIdentityNote(note) {
        if (!note?.verdict) return '';
        const when = note.at ? new Date(note.at).toLocaleDateString('ru-RU') : '';
        return `<p class="identity-candidates-state">Автопроверка${when ? ` ${when}` : ''}: ${this.escapeHtml((VERDICT_LABELS[note.verdict] || note.verdict).toLowerCase())}${note.reason ? ` — ${this.escapeHtml(note.reason)}` : ''}</p>`;
    };

    // ---------- Home task: «Спросить ИИ» and the check's guess ----------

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
        answer.hidden = !item.aiNote?.verdict;
        answer.innerHTML = this.renderIdentityNote(item.aiNote);
        form.after(answer);

        // The check's best guess opens on its own; checking a card costs one Kinopoisk request.
        if (item.aiNote?.suggestion && this.identityGuessShownKey !== item.key) {
            this.identityGuessShownKey = item.key;
            context.input.value = String(item.aiNote.suggestion);
            this.inspectIdentityCandidate(item, context.input.value, context);
        }
        askBtn.addEventListener('click', () => this.askIdentityAi(item, { ...context, askBtn, answer }));
    };

    proto.askIdentityAi = async function askIdentityAi(item, { input, verifyBtn, preview, askBtn, answer, title }) {
        const key = item.key;
        askBtn.disabled = true;
        askBtn.classList.add('btn--pending');
        askBtn.setAttribute('aria-busy', 'true');
        answer.hidden = false;
        answer.innerHTML = '<p class="identity-candidates-state">Ищем на Кинопоиске и сравниваем…</p>';
        try {
            const result = await this.getIdentityAi().resolveTask(item, { model: this.identityAiSettings?.model });
            if (this.selectedIdentityKey !== key || !answer.isConnected) return;
            this.renderIdentityAiUsage();
            answer.innerHTML = this.renderIdentityVerdict(result);
            if (result.verdict === 'match' && result.id) {
                input.value = String(result.id);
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
                        await this.idMappingService.snoozeUnmappedQueueItem(item.key, IdentityAiJudgeService.DEFER_DAYS.home, 'no-kp-page');
                        Utils.showToast(`«${title}» отложен на 14 дней`, 'success');
                        this.advanceIdentityTask();
                        await this.loadTmdbFallbacks();
                    } catch (error) {
                        Utils.showToast(`Не удалось отложить тайтл: ${error.message}`, 'error');
                        snooze.disabled = false;
                    }
                });
                answer.querySelector('.identity-ai-verdict').append(snooze);
            }
            if ((result.candidates || []).length) {
                answer.append(this.renderIdentityCandidateList(result.candidates, {
                    idLabel: 'KP',
                    onPick: (movie) => {
                        input.value = String(movie.id);
                        this.inspectIdentityCandidate(item, input.value, { verifyBtn, preview });
                    }
                }));
            }
        } catch (error) {
            if (!answer.isConnected) return;
            console.warn('[Admin] Identity check failed:', error);
            answer.innerHTML = `<p class="identity-candidates-state" data-tone="danger">${this.escapeHtml(error.message || 'Проверка не удалась')}</p>`;
        } finally {
            askBtn.disabled = false;
            askBtn.classList.remove('btn--pending');
            askBtn.removeAttribute('aria-busy');
        }
    };

    // ---------- ratings task: a Kinopoisk film without an IMDb ID ----------

    /** "tt1234567", an IMDb link, a TMDB link or a bare TMDB number. */
    function parseImdbOrTmdb(raw) {
        const text = String(raw || '').trim();
        const imdb = text.match(/tt\d{7,10}/i);
        if (imdb) return { imdbId: imdb[0].toLowerCase() };
        const tmdbLink = text.match(/themoviedb\.org\/(movie|tv)\/(\d+)/i);
        if (tmdbLink) return { tmdbId: Number(tmdbLink[2]), mediaType: tmdbLink[1].toLowerCase() };
        if (/^\d{1,9}$/.test(text)) return { tmdbId: Number(text) };
        return null;
    }

    proto.renderRatingsIdentityTask = function renderRatingsIdentityTask(task, panel) {
        const items = this.identityQueueItems || [];
        const position = items.findIndex((entry) => entry.key === task.key) + 1;
        const title = task.title || task.originalTitle || `Кинопоиск ${task.kinopoiskId}`;
        const query = encodeURIComponent(task.originalTitle || task.title || '');
        const poster = task.posterUrl
            ? `<img class="identity-task-poster" src="${this.escapeHtml(task.posterUrl)}" alt="">`
            : '<div class="identity-task-poster identity-task-poster--empty" aria-hidden="true">Нет постера</div>';
        const subtitle = [
            task.originalTitle ? this.escapeHtml(task.originalTitle) : '',
            task.year ? this.escapeHtml(String(task.year)) : '',
            `Кинопоиск ${this.escapeHtml(String(task.kinopoiskId))}`
        ].filter(Boolean).join(' · ');

        panel.innerHTML = `
            <div class="identity-task-head">
                ${poster}
                <div class="identity-task-info">
                    <div class="identity-task-tags">
                        <span class="identity-tag">Оценки</span>
                        <span class="identity-tag" title="Без IMDb ID карточку нельзя дополнить данными TMDB">Нужен IMDb ID</span>
                    </div>
                    <h4 class="identity-task-title">${this.escapeHtml(title)}</h4>
                    <p class="identity-task-sub">${subtitle}</p>
                    <div class="identity-task-links">
                        <a href="https://www.kinopoisk.ru/film/${encodeURIComponent(task.kinopoiskId)}/" target="_blank" rel="noopener noreferrer">Карточка Кинопоиска ↗</a>
                        ${query ? `<a href="https://www.themoviedb.org/search?query=${query}" target="_blank" rel="noopener noreferrer">Искать на TMDB ↗</a>` : ''}
                        ${query ? `<a href="https://www.imdb.com/find/?q=${query}" target="_blank" rel="noopener noreferrer">Искать на IMDb ↗</a>` : ''}
                    </div>
                </div>
            </div>
            <form class="identity-task-form" novalidate>
                <label class="identity-task-label" for="identityTaskKpInput">IMDb ID, ссылка IMDb или TMDB</label>
                <div class="identity-task-row">
                    <input type="text" id="identityTaskKpInput" class="admin-input" autocomplete="off" spellcheck="false" placeholder="например, tt1234567">
                    <button class="btn-verify-kp btn-verify-action" type="submit">Проверить</button>
                    <button class="identity-task-find identity-task-ai" type="button">Найти</button>
                </div>
                <p class="identity-task-hint">Enter показывает фильм на TMDB, затем «Подтвердить» сохраняет IMDb ID. «Найти» ищет сам: данные Кинопоиска, TMDB, затем ИИ.</p>
            </form>
            <div class="identity-ai-answer"${task.aiNote?.verdict ? '' : ' hidden'}>${this.renderIdentityNote(task.aiNote)}</div>
            <div class="tmdb-preview-container identity-task-preview" hidden></div>
            <div class="identity-task-footer">
                <button class="identity-task-defer" type="button" title="Убрать на 30 дней: у фильма ещё нет страницы IMDb или TMDB">Нет на IMDb</button>
                <button class="identity-task-next" type="button"${items.length < 2 ? ' disabled' : ''}>Следующий ›</button>
                <span class="identity-task-progress">${position} из ${items.length}</span>
            </div>
        `;

        panel.querySelector('.identity-task-poster')?.addEventListener('error', (event) => {
            event.currentTarget.replaceWith(Object.assign(document.createElement('div'), {
                className: 'identity-task-poster identity-task-poster--empty',
                textContent: 'Нет постера'
            }));
        });

        const input = panel.querySelector('#identityTaskKpInput');
        const verifyBtn = panel.querySelector('.btn-verify-action');
        const preview = panel.querySelector('.identity-task-preview');
        const answer = panel.querySelector('.identity-ai-answer');
        const findBtn = panel.querySelector('.identity-task-ai');
        const inspect = () => this.inspectRatingsCandidate(task, input.value, { verifyBtn, preview });

        panel.querySelector('.identity-task-form').addEventListener('submit', (event) => {
            event.preventDefault();
            inspect();
        });
        findBtn.addEventListener('click', () => this.findRatingsIdentity(task, { input, findBtn, answer, inspect }));
        panel.querySelector('.identity-task-next').addEventListener('click', () => this.advanceIdentityTask());
        panel.querySelector('.identity-task-defer').addEventListener('click', async (event) => {
            const btn = event.currentTarget;
            btn.disabled = true;
            try {
                await this.tmdbFallbackService.deferItem(task.kinopoiskId, IdentityAiJudgeService.DEFER_DAYS.ratings, { verdict: 'no_imdb', reason: 'Отложено вручную' });
                Utils.showToast(`«${title}» отложен на 30 дней`, 'success');
                this.advanceIdentityTask();
                await this.loadTmdbFallbacks();
            } catch (error) {
                Utils.showToast(`Не удалось отложить фильм: ${error.message}`, 'error');
                btn.disabled = false;
            }
        });

        // The check's best guess (a TMDB title) opens on its own; TMDB requests are free.
        if (task.aiNote?.suggestion && this.identityGuessShownKey !== task.key) {
            this.identityGuessShownKey = task.key;
            input.value = String(task.aiNote.suggestion);
            inspect();
        }
    };

    proto.findRatingsIdentity = async function findRatingsIdentity(task, { input, findBtn, answer, inspect }) {
        const key = task.key;
        findBtn.disabled = true;
        findBtn.classList.add('btn--pending');
        findBtn.setAttribute('aria-busy', 'true');
        answer.hidden = false;
        answer.innerHTML = '<p class="identity-candidates-state">Смотрим карточку Кинопоиска, ищем на TMDB…</p>';
        try {
            const result = await this.getIdentityAi().resolveTask(task, { model: this.identityAiSettings?.model });
            if (this.selectedIdentityKey !== key || !answer.isConnected) return;
            this.renderIdentityAiUsage();
            answer.innerHTML = this.renderIdentityVerdict(result);
            if (result.imdbId) {
                input.value = result.imdbId;
                inspect();
            } else if (result.tmdbId || (result.verdict === 'match' && result.id)) {
                input.value = String(result.tmdbId || result.id);
                inspect();
            }
            if (result.verdict !== 'match' && (result.candidates || []).length) {
                answer.append(this.renderIdentityCandidateList(result.candidates, {
                    idLabel: 'TMDB',
                    onPick: (movie) => {
                        input.value = `https://www.themoviedb.org/${movie.mediaType || 'movie'}/${movie.id}`;
                        inspect();
                    }
                }));
            }
        } catch (error) {
            if (!answer.isConnected) return;
            console.warn('[Admin] Ratings identity check failed:', error);
            answer.innerHTML = `<p class="identity-candidates-state" data-tone="danger">${this.escapeHtml(error.message || 'Проверка не удалась')}</p>`;
        } finally {
            findBtn.disabled = false;
            findBtn.classList.remove('btn--pending');
            findBtn.removeAttribute('aria-busy');
        }
    };

    /** Shows the TMDB title behind an IMDb or TMDB ID and offers «Подтвердить». */
    proto.inspectRatingsCandidate = async function inspectRatingsCandidate(task, rawValue, { verifyBtn, preview }) {
        const parsed = parseImdbOrTmdb(rawValue);
        if (!parsed) {
            Utils.showToast('Введите IMDb ID (tt1234567), ссылку IMDb или TMDB', 'warning');
            return;
        }
        const tmdb = this.getIdentityAi().tmdbService;
        verifyBtn.disabled = true;
        preview.hidden = false;
        preview.innerHTML = '<p class="identity-candidates-state">Ищем фильм на TMDB…</p>';
        try {
            let imdbId = parsed.imdbId || null;
            let movie = null;
            if (imdbId) {
                movie = await tmdb.findByImdbId(imdbId);
            } else {
                // A bare number may be a film or a series: try the film first.
                let type = parsed.mediaType || 'movie';
                let external = await tmdb.getExternalIds(parsed.tmdbId, type).catch(() => null);
                if (!external?.imdb_id && !parsed.mediaType) {
                    type = 'tv';
                    external = await tmdb.getExternalIds(parsed.tmdbId, type).catch(() => null);
                }
                imdbId = external?.imdb_id || null;
                movie = await tmdb.getListingDetails(parsed.tmdbId, type).catch(() => null);
            }
            const movieTitle = movie?.name || movie?.title || movie?.alternativeName || 'Фильм TMDB';
            const movieYear = Number(movie?.year) || null;
            const moviePoster = movie?.posterUrl || movie?.poster?.url || '';
            const tmdbId = Number(movie?.tmdbId || movie?.id) || parsed.tmdbId || null;
            const yearDiff = task.year && movieYear ? Math.abs(task.year - movieYear) : 0;
            const checks = [];
            if (task.year && movieYear) {
                checks.push(`<span class="identity-tag" data-tone="${yearDiff <= 1 ? 'success' : yearDiff > 3 ? 'danger' : 'warning'}">${yearDiff === 0 ? 'год совпадает' : `год: КП ${task.year}, TMDB ${movieYear}`}</span>`);
            }
            if (!IdentityAiJudgeService.isValidImdbId(imdbId)) {
                checks.push('<span class="identity-tag" data-tone="danger">у этого тайтла на TMDB нет IMDb ID</span>');
            }
            preview.innerHTML = `
                <div class="identity-verdict">
                    ${moviePoster ? `<img class="identity-candidate-poster" src="${this.escapeHtml(moviePoster)}" alt="">` : '<span class="identity-candidate-poster" aria-hidden="true"></span>'}
                    <div class="identity-candidate-text">
                        <span class="identity-candidate-title">${this.escapeHtml(movieTitle)}${movieYear ? ` <span class="identity-candidate-year">${movieYear}</span>` : ''}</span>
                        <span class="identity-candidate-meta">${imdbId ? `IMDb ${this.escapeHtml(imdbId)}` : 'IMDb нет'}${tmdbId ? ` · TMDB ${tmdbId}` : ''}</span>
                        <span class="identity-task-tags">${checks.join('')}</span>
                        ${imdbId ? `<a class="identity-verdict-link" href="https://www.imdb.com/title/${encodeURIComponent(imdbId)}/" target="_blank" rel="noopener noreferrer">Открыть на IMDb ↗</a>` : ''}
                    </div>
                    ${IdentityAiJudgeService.isValidImdbId(imdbId) ? '<button class="btn-confirm-map btn-confirm-action" type="button">Подтвердить</button>' : ''}
                </div>
            `;
            if (!movie && !imdbId) {
                preview.innerHTML = '<p class="identity-candidates-state" data-tone="danger">На TMDB такого тайтла нет.</p>';
                return;
            }
            preview.querySelector('img')?.addEventListener('error', (event) => {
                event.currentTarget.replaceWith(Object.assign(document.createElement('span'), { className: 'identity-candidate-poster' }));
            });
            const confirmBtn = preview.querySelector('.btn-confirm-action');
            confirmBtn?.addEventListener('click', async () => {
                confirmBtn.disabled = true;
                confirmBtn.textContent = 'Сохраняем…';
                try {
                    await this.tmdbFallbackService.saveManualMapping(task, imdbId, this.currentUser?.uid || 'admin', { tmdbId, via: 'admin' });
                    Utils.showToast(`IMDb ${imdbId} сохранён для «${task.title || task.kinopoiskId}»`, 'success');
                    this.advanceIdentityTask();
                    await this.loadTmdbFallbacks();
                } catch (error) {
                    Utils.showToast(`Не удалось сохранить: ${error.message}`, 'error');
                    confirmBtn.disabled = false;
                    confirmBtn.textContent = 'Подтвердить';
                }
            });
            confirmBtn?.focus();
        } catch (error) {
            console.warn('[Admin] TMDB lookup failed:', error);
            preview.innerHTML = `<p class="identity-candidates-state" data-tone="danger">Проверка не удалась: ${this.escapeHtml(error.message)}</p>`;
        } finally {
            verifyBtn.disabled = false;
        }
    };
})();
