/**
 * «Проверка ID», page side: finds the missing identity for one queue task and says
 * how sure it is. Two kinds of task share one queue:
 *   - 'home': a TMDB title on Home without its Kinopoisk card (answer: a kpId);
 *   - 'ratings': a Kinopoisk film without an IMDb ID, so its card cannot be filled
 *     from TMDB (answer: a TMDB title and its imdbId).
 * Each task goes down a cascade and stops at the first sure answer: IDs the source
 * already knows, the app's own resolver, a title + year + type search, and only
 * then DeepSeek through the admin-only `identityAiJudge` function. Every AI "match"
 * is re-checked against the type and year rules before the page may save it.
 */
const IDENTITY_AI_JUDGE_URL = 'https://us-central1-movielistdb-13208.cloudfunctions.net/identityAiJudge';

class IdentityAiJudgeService {
    static SETTINGS_KEY = 'identity_ai_settings_v1';
    static USAGE_KEY = 'identity_ai_usage_v1';
    static DEFAULT_SETTINGS = Object.freeze({ model: 'deepseek-flash', threshold: 0.9, autoRun: true });
    static MAX_CANDIDATES = 6;
    // The automatic run on opening the section skips tasks checked within this time.
    static RECHECK_MS = 7 * 24 * 60 * 60 * 1000;
    // How long a task leaves the queue when its catalog has no such title.
    static DEFER_DAYS = Object.freeze({ home: 14, ratings: 30 });
    // Upper estimate in USD per 1M tokens (peak-hour deepseek-flash prices); the
    // real bill is on the DeepSeek balance shown in «API-ключи».
    static PRICE_PER_MILLION = Object.freeze({ input: 0.30, cachedInput: 0.006, output: 1.20 });

    constructor({ idMappingService, kinopoiskService, tmdbService = null, firebaseManager = null, fetchImpl = null, storage = null } = {}) {
        this.idMappingService = idMappingService;
        this.kinopoiskService = kinopoiskService;
        this.tmdbService = tmdbService;
        this.firebaseManager = firebaseManager;
        this.fetchImpl = fetchImpl || ((...args) => fetch(...args));
        this.storage = storage || (typeof chrome !== 'undefined' && chrome.storage?.local ? chrome.storage.local : null);
        this.memory = {};
        this.usageChain = Promise.resolve();
    }

    // ---------- storage ----------

    async _get(key) {
        if (!this.storage) return this.memory[key];
        return new Promise((resolve) => this.storage.get([key], (res) => resolve(res?.[key])));
    }

    async _set(key, value) {
        if (!this.storage) {
            this.memory[key] = value;
            return;
        }
        await new Promise((resolve) => this.storage.set({ [key]: value }, resolve));
    }

    async getSettings() {
        const stored = await this._get(IdentityAiJudgeService.SETTINGS_KEY);
        return IdentityAiJudgeService.normalizeSettings(stored);
    }

    async saveSettings(patch) {
        const next = IdentityAiJudgeService.normalizeSettings({ ...(await this.getSettings()), ...(patch || {}) });
        await this._set(IdentityAiJudgeService.SETTINGS_KEY, next);
        return next;
    }

    static normalizeSettings(raw) {
        const defaults = IdentityAiJudgeService.DEFAULT_SETTINGS;
        const model = typeof raw?.model === 'string' && /^[a-z0-9][a-z0-9._-]{1,63}$/i.test(raw.model) ? raw.model : defaults.model;
        const threshold = Number(raw?.threshold);
        return {
            model,
            threshold: Number.isFinite(threshold) ? Math.min(1, Math.max(0.5, Math.round(threshold * 100) / 100)) : defaults.threshold,
            autoRun: raw?.autoRun !== false
        };
    }

    async getUsage() {
        const stored = await this._get(IdentityAiJudgeService.USAGE_KEY);
        return {
            requests: Number(stored?.requests) || 0,
            promptTokens: Number(stored?.promptTokens) || 0,
            completionTokens: Number(stored?.completionTokens) || 0,
            cacheHitTokens: Number(stored?.cacheHitTokens) || 0,
            since: Number(stored?.since) || null
        };
    }

    // Serialized: a queue run answers two tasks at a time.
    addUsage(usage) {
        this.usageChain = this.usageChain.then(async () => {
            const current = await this.getUsage();
            await this._set(IdentityAiJudgeService.USAGE_KEY, {
                requests: current.requests + 1,
                promptTokens: current.promptTokens + (Number(usage?.promptTokens) || 0),
                completionTokens: current.completionTokens + (Number(usage?.completionTokens) || 0),
                cacheHitTokens: current.cacheHitTokens + (Number(usage?.cacheHitTokens) || 0),
                since: current.since || Date.now()
            });
        }).catch(() => {});
        return this.usageChain;
    }

    async resetUsage() {
        await this.usageChain;
        await this._set(IdentityAiJudgeService.USAGE_KEY, null);
    }

    static estimateCostUsd(usage) {
        const price = IdentityAiJudgeService.PRICE_PER_MILLION;
        const hit = Math.min(usage.cacheHitTokens || 0, usage.promptTokens || 0);
        const miss = Math.max(0, (usage.promptTokens || 0) - hit);
        return (miss * price.input + hit * price.cachedInput + (usage.completionTokens || 0) * price.output) / 1_000_000;
    }

    // ---------- pure rules ----------

    static normalizeTitle(value) {
        return String(value || '')
            .normalize('NFKD')
            .replace(/\p{M}+/gu, '')
            .toLowerCase()
            .replace(/ё/g, 'е')
            .replace(/&/g, ' and ')
            .replace(/[^\p{L}\p{N}]+/gu, ' ')
            .trim();
    }

    static yearTolerance(mediaType) {
        return mediaType === 'tv' ? 2 : 1;
    }

    static isValidImdbId(value) {
        return typeof value === 'string' && /^tt\d{7,10}$/i.test(value.trim());
    }

    /** Kinopoisk search document → the compact candidate the judge sees (id = kpId). */
    static toKinopoiskCandidate(doc) {
        const names = (list) => (Array.isArray(list)
            ? list.map((entry) => (typeof entry === 'string' ? entry : entry?.name || entry?.country || entry?.genre)).filter(Boolean).slice(0, 5)
            : []);
        const kpId = Number(doc?.kinopoiskId || doc?.id || doc?.kpId);
        if (!Number.isSafeInteger(kpId) || kpId <= 0) return null;
        return {
            id: kpId,
            kpId,
            name: String(doc.name || doc.nameRu || doc.alternativeName || doc.enName || ''),
            original: String(doc.alternativeName || doc.enName || doc.nameOriginal || doc.nameEn || ''),
            year: Number(doc.year) || null,
            type: doc.type ? String(doc.type) : '',
            isSeries: doc.isSeries === true || doc.serial === true,
            countries: names(doc.countries),
            genres: names(doc.genres),
            movieLength: Number(doc.movieLength || doc.filmLength) || null,
            seriesLength: Number(doc.seriesLength) || null,
            description: String(doc.shortDescription || doc.description || '').slice(0, 400),
            poster: doc.posterUrl || doc.poster?.previewUrl || doc.poster?.url || ''
        };
    }

    /** TMDB search result → candidate (id = tmdbId). */
    static toTmdbCandidate(result, mediaType, buildImageUrl = null) {
        const id = Number(result?.id);
        if (!Number.isSafeInteger(id) || id <= 0) return null;
        const date = mediaType === 'tv' ? result.first_air_date : result.release_date;
        return {
            id,
            tmdbId: id,
            mediaType,
            name: String((mediaType === 'tv' ? result.name : result.title) || ''),
            original: String((mediaType === 'tv' ? result.original_name : result.original_title) || ''),
            year: Number(String(date || '').slice(0, 4)) || null,
            type: mediaType === 'tv' ? 'tv-series' : 'movie',
            countries: Array.isArray(result.origin_country) ? result.origin_country.slice(0, 5) : [],
            description: String(result.overview || '').slice(0, 400),
            poster: result.poster_path && buildImageUrl ? buildImageUrl(result.poster_path, 'w185') : ''
        };
    }

    /** The names one task is known by, normalized, original first. */
    static taskNames(task) {
        const names = task.kind === 'ratings'
            ? [task.facts?.alternativeName, task.facts?.enName, task.facts?.name, task.alternativeName, task.name]
            : [task.originalTitle, task.title];
        return [...new Set(names.map((name) => IdentityAiJudgeService.normalizeTitle(name)).filter(Boolean))];
    }

    static taskYear(task) {
        return Number(task.kind === 'ratings' ? (task.facts?.year || task.year) : task.year) || null;
    }

    static taskMediaType(task) {
        if (task.kind === 'ratings') return task.facts?.isSeries ? 'tv' : 'movie';
        return task.mediaType === 'tv' ? 'tv' : 'movie';
    }

    isCompatible(task, candidate) {
        if (task.kind === 'ratings') return candidate.mediaType === IdentityAiJudgeService.taskMediaType(task);
        if (!this.idMappingService?.isCompatibleType) return true;
        return this.idMappingService.isCompatibleType(task.mediaType, candidate.type, candidate);
    }

    /**
     * Settles what needs no AI: nothing found → "no_match"; exactly one candidate with
     * one of the task's names, the same year and a compatible type → "match".
     * @returns {Object|null} a verdict, or null when the AI has to decide
     */
    prejudge(task, candidates) {
        const where = task.kind === 'ratings' ? 'TMDB' : 'Кинопоиска';
        if (!candidates.length) {
            return { verdict: 'no_match', id: null, confidence: 0.95, reasons: [`Поиск ${where} не нашёл ни одного кандидата`], by: 'rules' };
        }
        const names = new Set(IdentityAiJudgeService.taskNames(task));
        const year = IdentityAiJudgeService.taskYear(task);
        if (!names.size || !year) return null;
        // A remake shares the name but not the year; only one exact fit is settled here.
        const exact = candidates.filter((candidate) => (
            (names.has(IdentityAiJudgeService.normalizeTitle(candidate.original))
                || names.has(IdentityAiJudgeService.normalizeTitle(candidate.name)))
            && candidate.year === year
            && this.isCompatible(task, candidate)
        ));
        if (exact.length !== 1) return null;
        return {
            verdict: 'match',
            id: exact[0].id,
            confidence: 0.99,
            reasons: ['Совпали название, год и тип'],
            by: 'rules'
        };
    }

    /** The checks the AI cannot override. A failed check turns "match" into "uncertain". */
    applyGates(task, candidates, result) {
        if (result.verdict !== 'match') return result;
        const candidate = candidates.find((entry) => entry.id === result.id);
        const unsure = (reason) => ({ ...result, verdict: 'uncertain', reasons: [reason, ...result.reasons].slice(0, 3) });
        if (!candidate) return { ...unsure('ИИ выбрал ID не из списка кандидатов'), id: null };
        if (!this.isCompatible(task, candidate)) return unsure('Тип не совпадает: фильм и сериал');
        const year = IdentityAiJudgeService.taskYear(task);
        const tolerance = IdentityAiJudgeService.yearTolerance(IdentityAiJudgeService.taskMediaType(task));
        if (year && candidate.year && Math.abs(year - candidate.year) > tolerance) {
            return unsure(`Год расходится: ${year} и ${candidate.year}`);
        }
        return result;
    }

    /**
     * What a queue run does with an answer: save the link, defer the task (the other
     * catalog has no such title yet), or leave it to the admin.
     */
    static decideAction(result, threshold) {
        if (!result || result.error) return 'keep';
        if (result.verdict === 'match' && result.confidence >= threshold) {
            const found = result.kind === 'ratings' ? IdentityAiJudgeService.isValidImdbId(result.imdbId) : Boolean(result.id);
            return found ? 'save' : 'keep';
        }
        if (result.verdict === 'no_imdb') return 'defer';
        if (result.verdict === 'no_match' && result.confidence >= threshold) return 'defer';
        return 'keep';
    }

    // ---------- the one queue ----------

    /** A Kinopoisk queue name that only says "nothing": the facts fill it later. */
    static isPlaceholderName(name) {
        const value = String(name || '').trim();
        return !value || /^unknown title$/i.test(value) || /^фильм кинопоиска$/i.test(value);
    }

    /**
     * Home's unmapped TMDB titles and the Kinopoisk films without an IMDb ID as one
     * list of tasks with a shared shape: kind, key, title, originalTitle, year,
     * posterUrl, priority and whether the task is deferred.
     */
    static buildQueueTasks(homeItems = [], ratingsItems = [], now = Date.now()) {
        const home = (homeItems || []).map((item) => ({
            ...item,
            kind: 'home',
            deferred: Boolean(item.snoozedUntil && now < item.snoozedUntil
                && (item.manualStatus === 'no-kp-page' || item.manualStatus === 'ignored'))
        }));
        const ratings = (ratingsItems || [])
            .filter((item) => Number(item?.kinopoiskId) > 0)
            .map((item) => {
                const placeholder = IdentityAiJudgeService.isPlaceholderName(item.name);
                return {
                    ...item,
                    kind: 'ratings',
                    key: `kp:${item.kinopoiskId}`,
                    title: placeholder ? (item.alternativeName || '') : item.name,
                    originalTitle: item.alternativeName && item.alternativeName !== item.name ? item.alternativeName : '',
                    year: Number(item.year) || null,
                    posterUrl: item.posterUrl || '',
                    priority: 'MEDIUM',
                    snoozedUntil: Number(item.deferredUntil) || null,
                    deferred: Number(item.deferredUntil) > now
                };
            });
        return [...home, ...ratings];
    }

    static countQueueTasks(tasks = []) {
        const counts = { all: 0, critical: 0, home: 0, ratings: 0, snoozed: 0 };
        for (const task of tasks) {
            if (task.deferred) {
                counts.snoozed += 1;
                continue;
            }
            counts.all += 1;
            counts[task.kind === 'ratings' ? 'ratings' : 'home'] += 1;
            if (task.kind === 'home' && task.priority === 'CRITICAL') counts.critical += 1;
        }
        return counts;
    }

    /** Home's top 12 first, then by priority, how often Home saw it and its rank. */
    static sortQueueTasks(tasks = []) {
        const weight = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
        const rank = (task) => {
            if (Number.isInteger(task.productRank) && task.productRank > 0) return task.productRank;
            if (Number.isInteger(task.tmdbRank) && task.tmdbRank > 0) return task.tmdbRank;
            return 999;
        };
        const time = (value) => Number(value?.seconds ? value.seconds * 1000 : value) || 0;
        return [...tasks].sort((a, b) => (
            (weight[b.priority] || 1) - (weight[a.priority] || 1)
            || (b.timesSeen || 1) - (a.timesSeen || 1)
            || rank(a) - rank(b)
            || time(b.updatedAt || b.reportedAt) - time(a.updatedAt || a.reportedAt)
        ));
    }

    /** Whether the automatic run on opening the section should look at this task again. */
    static isDue(task, now = Date.now()) {
        const at = Number(task?.aiNote?.at) || 0;
        return !at || now - at >= IdentityAiJudgeService.RECHECK_MS;
    }

    // ---------- network: candidates ----------

    async collectKinopoiskCandidates(task) {
        const queries = [...new Set([task.originalTitle, task.title].map((value) => String(value || '').trim()).filter(Boolean))];
        const year = Number(task.year) || null;
        const byId = new Map();
        for (const [index, query] of queries.entries()) {
            const data = await this.kinopoiskService.searchMovies(query, 1, IdentityAiJudgeService.MAX_CANDIDATES);
            for (const doc of data?.docs || []) {
                const candidate = IdentityAiJudgeService.toKinopoiskCandidate(doc);
                if (candidate && !byId.has(candidate.id)) byId.set(candidate.id, candidate);
            }
            // The second search costs Kinopoisk quota; skip it once the first found a close year.
            const hasCloseYear = [...byId.values()].some((candidate) => year && candidate.year && Math.abs(candidate.year - year) <= 1);
            if (index === 0 && byId.size >= 3 && hasCloseYear) break;
        }
        return [...byId.values()].slice(0, IdentityAiJudgeService.MAX_CANDIDATES);
    }

    // TMDB search is free; ask with every known name, then without the year.
    async collectTmdbCandidates(task) {
        const facts = task.facts || {};
        const mediaType = IdentityAiJudgeService.taskMediaType(task);
        const queries = [...new Set([facts.alternativeName, facts.enName, facts.name, task.alternativeName, task.name]
            .map((value) => String(value || '').trim()).filter(Boolean))];
        const year = IdentityAiJudgeService.taskYear(task);
        const buildImageUrl = this.tmdbService?.buildImageUrl?.bind(this.tmdbService) || null;
        const byId = new Map();
        const search = async (withYear) => {
            for (const query of queries) {
                const results = await this.tmdbService.searchByTitleYearCandidates(query, withYear ? year : null, mediaType);
                for (const result of results.slice(0, IdentityAiJudgeService.MAX_CANDIDATES)) {
                    const candidate = IdentityAiJudgeService.toTmdbCandidate(result, mediaType, buildImageUrl);
                    if (candidate && !byId.has(candidate.id)) byId.set(candidate.id, candidate);
                }
            }
        };
        await search(Boolean(year));
        if (!byId.size && year) await search(false);
        return [...byId.values()].slice(0, IdentityAiJudgeService.MAX_CANDIDATES);
    }

    async collectHomeSource(task) {
        const source = {
            title: task.title || '',
            originalTitle: task.originalTitle || '',
            year: Number(task.year) || null,
            mediaType: task.mediaType === 'tv' ? 'tv' : 'movie',
            section: task.section || ''
        };
        if (this.tmdbService?.getIdentityFacts) {
            try {
                Object.assign(source, await this.tmdbService.getIdentityFacts(task.tmdbId, source.mediaType));
            } catch (error) {
                console.warn('[IdentityAiJudge] TMDB facts unavailable:', error?.message || error);
            }
        }
        return source;
    }

    static ratingsSource(task) {
        const facts = task.facts || {};
        return {
            title: facts.name || task.name || '',
            originalTitle: facts.alternativeName || facts.enName || task.alternativeName || '',
            year: IdentityAiJudgeService.taskYear(task),
            mediaType: IdentityAiJudgeService.taskMediaType(task),
            countries: facts.countries || [],
            runtime: facts.movieLength || facts.seriesLength || null,
            overview: facts.description || ''
        };
    }

    // ---------- network: DeepSeek ----------

    async _getIdToken() {
        const user = this.firebaseManager?.getCurrentUser?.()
            || (typeof firebase !== 'undefined' ? firebase.auth?.().currentUser : null);
        if (!user || typeof user.getIdToken !== 'function') {
            throw IdentityAiJudgeService.error('AUTH_REQUIRED', 'Войдите как администратор');
        }
        return user.getIdToken();
    }

    static error(code, message, status = 0) {
        const error = new Error(message);
        error.code = code;
        error.status = status;
        return error;
    }

    static describeError(code) {
        const messages = {
            AI_KEY_MISSING: 'Нет активного ключа DeepSeek. Добавьте его в «API-ключи».',
            AI_KEY_REJECTED: 'DeepSeek отклонил ключ. Проверьте его в «API-ключи».',
            AI_BALANCE_EMPTY: 'На балансе DeepSeek закончились деньги.',
            AI_RATE_LIMITED: 'DeepSeek просит подождать: слишком много запросов.',
            AI_TIMEOUT: 'DeepSeek не ответил вовремя.',
            AI_UNAVAILABLE: 'DeepSeek сейчас недоступен.',
            ADMIN_REQUIRED: 'Нужны права администратора.',
            AUTH_REQUIRED: 'Войдите как администратор.'
        };
        return messages[code] || 'ИИ-проверка не удалась.';
    }

    async _call(body) {
        const idToken = await this._getIdToken();
        const response = await this.fetchImpl(IDENTITY_AI_JUDGE_URL, {
            method: 'POST',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`
            },
            body: JSON.stringify(body)
        });
        let payload;
        try {
            payload = await response.json();
        } catch {
            payload = null;
        }
        if (!response.ok || !payload || !('data' in payload)) {
            const code = payload?.error?.code || 'AI_JUDGE_FAILED';
            throw IdentityAiJudgeService.error(code, IdentityAiJudgeService.describeError(code), response.status);
        }
        return payload.data;
    }

    async listModels() {
        return this._call({ action: 'models' });
    }

    async askAi(task, candidates, source, model) {
        const answer = await this._call({
            action: 'judge',
            model,
            from: task.kind === 'ratings' ? 'kinopoisk' : 'tmdb',
            to: task.kind === 'ratings' ? 'tmdb' : 'kinopoisk',
            source,
            candidates: candidates.map(({ poster, isSeries, kpId, tmdbId, mediaType, ...rest }) => rest)
        });
        if (!answer || typeof answer !== 'object') {
            throw IdentityAiJudgeService.error('AI_JUDGE_FAILED', IdentityAiJudgeService.describeError('AI_JUDGE_FAILED'));
        }
        await this.addUsage(answer.usage);
        const result = this.applyGates(task, candidates, {
            verdict: answer.verdict,
            id: Number(answer.id ?? answer.kpId) || null,
            confidence: Number(answer.confidence) || 0,
            reasons: Array.isArray(answer.reasons) ? answer.reasons.map(String).slice(0, 3) : []
        });
        return { ...result, by: 'ai', model: answer.model || model };
    }

    // ---------- the cascade ----------

    /**
     * Full answer for one queue task.
     * @param {Object} task - a queue task ('home' or 'ratings')
     * @param {{model?:string, useAi?:boolean}} [options]
     * @returns {Promise<Object>} {kind, verdict, id, confidence, reasons, by, model?, candidates,
     *   kpId? (home), tmdbId?/imdbId?/facts? (ratings)}
     */
    async resolveTask(task, { model, useAi = true } = {}) {
        const settings = await this.getSettings();
        const chosenModel = model || settings.model;
        return task.kind === 'ratings'
            ? this.resolveRatingsTask(task, { model: chosenModel, useAi })
            : this.resolveHomeTask(task, { model: chosenModel, useAi });
    }

    async resolveHomeTask(task, { model, useAi }) {
        const base = { kind: 'home', candidates: [] };
        // 1. The app's own resolver: TMDB external IDs → Kinopoisk, verified metadata search.
        if (this.idMappingService?.resolveBatch && this.kinopoiskService) {
            try {
                const resolved = (await this.idMappingService.resolveBatch([task], {
                    forceRefresh: true,
                    kinopoiskService: this.kinopoiskService,
                    skipQueue: true
                }))?.get?.(task.key);
                const kpId = Number(resolved?.kinopoiskId);
                if (resolved?.status === 'resolved' && kpId > 0) {
                    return { ...base, verdict: 'match', id: kpId, kpId, confidence: 1, reasons: ['Связь нашлась через внешние ID'], by: 'cascade' };
                }
            } catch (error) {
                console.warn('[IdentityAiJudge] Resolver cascade failed:', error?.message || error);
            }
        }
        // 2. Kinopoisk search with the exact-fit rule.
        const candidates = await this.collectKinopoiskCandidates(task);
        const settled = this.prejudge(task, candidates);
        if (settled || !useAi) {
            const answer = settled || { verdict: 'uncertain', id: null, confidence: 0, reasons: ['Правила не решили, ИИ не спрашивали'], by: 'rules' };
            return { ...base, ...answer, kpId: answer.id, candidates };
        }
        // 3. DeepSeek.
        const answer = await this.askAi(task, candidates, await this.collectHomeSource(task), model);
        return { ...base, ...answer, kpId: answer.id, candidates };
    }

    async resolveRatingsTask(task, { model, useAi }) {
        const kinopoiskId = Number(task.kinopoiskId);
        const facts = task.facts || await this.kinopoiskService.getIdentityFacts(kinopoiskId);
        const base = { kind: 'ratings', candidates: [], facts };
        if (!facts) {
            return { ...base, verdict: 'no_match', id: null, confidence: 0.95, reasons: ['Кинопоиск не отдаёт эту карточку'], by: 'kp' };
        }
        const withFacts = { ...task, facts };
        // 1. Kinopoisk already knows the IMDb or the TMDB ID.
        if (IdentityAiJudgeService.isValidImdbId(facts.externalId?.imdb)) {
            return { ...base, verdict: 'match', id: facts.externalId.tmdb || null, tmdbId: facts.externalId.tmdb || null, imdbId: facts.externalId.imdb, confidence: 1, reasons: ['IMDb ID теперь есть в карточке Кинопоиска'], by: 'kp' };
        }
        if (facts.externalId?.tmdb) {
            try {
                const answer = await this.withImdb(withFacts, {
                    ...base, verdict: 'match', id: facts.externalId.tmdb, confidence: 1, reasons: ['TMDB ID указан в карточке Кинопоиска'], by: 'kp'
                });
                if (answer.imdbId || answer.verdict === 'no_imdb') return answer;
            } catch (error) {
                // A TMDB ID of the other type (film vs series) answers 404; search instead.
                console.warn('[IdentityAiJudge] Kinopoisk TMDB ID did not resolve:', error?.message || error);
            }
        }
        // 2. TMDB search with the exact-fit rule.
        const candidates = await this.collectTmdbCandidates(withFacts);
        const settled = this.prejudge(withFacts, candidates);
        if (settled || !useAi) {
            const answer = settled || { verdict: 'uncertain', id: null, confidence: 0, reasons: ['Правила не решили, ИИ не спрашивали'], by: 'rules' };
            return this.withImdb(withFacts, { ...base, ...answer, candidates });
        }
        // 3. DeepSeek.
        const answer = await this.askAi(withFacts, candidates, IdentityAiJudgeService.ratingsSource(withFacts), model);
        return this.withImdb(withFacts, { ...base, ...answer, candidates });
    }

    /** A TMDB match is only useful with its IMDb ID; TMDB without one means «нет IMDb». */
    async withImdb(task, result) {
        if (result.verdict !== 'match' || !result.id) return result;
        const mediaType = IdentityAiJudgeService.taskMediaType(task);
        const external = await this.tmdbService.getExternalIds(result.id, mediaType);
        // null is a failed request, not "no IMDb": never defer a film because TMDB hiccuped.
        if (!external) throw IdentityAiJudgeService.error('TMDB_UNAVAILABLE', 'TMDB не ответил на запрос внешних ID');
        const imdbId = typeof external?.imdb_id === 'string' ? external.imdb_id.trim() : '';
        if (IdentityAiJudgeService.isValidImdbId(imdbId)) return { ...result, tmdbId: result.id, imdbId };
        return {
            ...result,
            tmdbId: result.id,
            verdict: 'no_imdb',
            reasons: ['Фильм есть на TMDB, но IMDb ID у него пока нет', ...result.reasons].slice(0, 3)
        };
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = IdentityAiJudgeService;
}
if (typeof window !== 'undefined') {
    window.IdentityAiJudgeService = IdentityAiJudgeService;
}
