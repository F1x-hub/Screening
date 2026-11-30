/**
 * «Проверка ID» AI judge, page side. Finds Kinopoisk candidates for one queue item,
 * settles the obvious cases itself, asks the admin-only `identityAiJudge` function
 * (DeepSeek, key in the provider key vault) about the rest, and re-checks every
 * "match" against the type and year rules before the page may save it.
 */
const IDENTITY_AI_JUDGE_URL = 'https://us-central1-movielistdb-13208.cloudfunctions.net/identityAiJudge';

class IdentityAiJudgeService {
    static SETTINGS_KEY = 'identity_ai_settings_v1';
    static USAGE_KEY = 'identity_ai_usage_v1';
    static DEFAULT_SETTINGS = Object.freeze({ model: 'deepseek-flash', threshold: 0.9, autoAsk: false });
    static MAX_CANDIDATES = 6;
    // Upper estimate in USD per 1M tokens (peak-hour deepseek-flash prices); the
    // real bill is on the DeepSeek balance shown in «Ключи провайдеров».
    static PRICE_PER_MILLION = Object.freeze({ input: 0.30, cachedInput: 0.006, output: 1.20 });

    constructor({ idMappingService, kinopoiskService, tmdbService = null, firebaseManager = null, fetchImpl = null, storage = null } = {}) {
        this.idMappingService = idMappingService;
        this.kinopoiskService = kinopoiskService;
        this.tmdbService = tmdbService;
        this.firebaseManager = firebaseManager;
        this.fetchImpl = fetchImpl || ((...args) => fetch(...args));
        this.storage = storage || (typeof chrome !== 'undefined' && chrome.storage?.local ? chrome.storage.local : null);
        this.memory = {};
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
            autoAsk: raw?.autoAsk === true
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

    async addUsage(usage) {
        const current = await this.getUsage();
        const next = {
            requests: current.requests + 1,
            promptTokens: current.promptTokens + (Number(usage?.promptTokens) || 0),
            completionTokens: current.completionTokens + (Number(usage?.completionTokens) || 0),
            cacheHitTokens: current.cacheHitTokens + (Number(usage?.cacheHitTokens) || 0),
            since: current.since || Date.now()
        };
        await this._set(IdentityAiJudgeService.USAGE_KEY, next);
        return next;
    }

    async resetUsage() {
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

    /** Kinopoisk search document → the compact candidate the judge sees. */
    static toCandidate(doc) {
        const names = (list) => (Array.isArray(list)
            ? list.map((entry) => (typeof entry === 'string' ? entry : entry?.name || entry?.country || entry?.genre)).filter(Boolean).slice(0, 5)
            : []);
        const kpId = Number(doc?.kinopoiskId || doc?.id || doc?.kpId);
        if (!Number.isSafeInteger(kpId) || kpId <= 0) return null;
        return {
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

    /**
     * Settles what needs no AI: nothing found → "no_match"; exactly one candidate with
     * the same original title, the same year and a compatible type → "match".
     * @returns {Object|null} a verdict, or null when the AI has to decide
     */
    prejudge(item, candidates) {
        if (!candidates.length) {
            return { verdict: 'no_match', kpId: null, confidence: 0.95, reasons: ['Поиск Кинопоиска не нашёл ни одного кандидата'], by: 'rules' };
        }
        const original = IdentityAiJudgeService.normalizeTitle(item.originalTitle || item.title);
        if (!original) return null;
        const sameName = candidates.filter((candidate) => (
            IdentityAiJudgeService.normalizeTitle(candidate.original) === original
            || IdentityAiJudgeService.normalizeTitle(candidate.name) === original
        ));
        const year = Number(item.year) || null;
        if (!year) return null;
        // A remake shares the name but not the year; only one exact fit is settled here.
        const exact = sameName.filter((candidate) => candidate.year === year && this.isCompatible(item, candidate));
        if (exact.length !== 1) return null;
        const [candidate] = exact;
        return {
            verdict: 'match',
            kpId: candidate.kpId,
            confidence: 0.99,
            reasons: ['Совпали оригинальное название, год и тип'],
            by: 'rules'
        };
    }

    isCompatible(item, candidate) {
        if (!this.idMappingService?.isCompatibleType) return true;
        return this.idMappingService.isCompatibleType(item.mediaType, candidate.type, candidate);
    }

    /** The checks the AI cannot override. A failed check turns "match" into "uncertain". */
    applyGates(item, candidates, result) {
        if (result.verdict !== 'match') return result;
        const candidate = candidates.find((entry) => entry.kpId === result.kpId);
        if (!candidate) {
            return { ...result, verdict: 'uncertain', kpId: null, reasons: ['ИИ выбрал ID не из списка кандидатов', ...result.reasons].slice(0, 3) };
        }
        if (!this.isCompatible(item, candidate)) {
            return { ...result, verdict: 'uncertain', reasons: [`Тип не совпадает: TMDB ${item.mediaType}, КП ${candidate.type || '—'}`, ...result.reasons].slice(0, 3) };
        }
        const year = Number(item.year) || null;
        if (year && candidate.year && Math.abs(year - candidate.year) > IdentityAiJudgeService.yearTolerance(item.mediaType)) {
            return { ...result, verdict: 'uncertain', reasons: [`Год расходится: TMDB ${year}, КП ${candidate.year}`, ...result.reasons].slice(0, 3) };
        }
        return result;
    }

    /** What a queue run does with a verdict: save the link, snooze the title, or leave it. */
    static decideAction(result, threshold) {
        if (!result || result.error) return 'keep';
        if (result.verdict === 'match' && result.kpId && result.confidence >= threshold) return 'save';
        if (result.verdict === 'no_match' && result.confidence >= threshold) return 'snooze';
        return 'keep';
    }

    // ---------- network ----------

    async collectCandidates(item) {
        const queries = [...new Set([item.originalTitle, item.title].map((value) => String(value || '').trim()).filter(Boolean))];
        const year = Number(item.year) || null;
        const byId = new Map();
        for (const [index, query] of queries.entries()) {
            const data = await this.kinopoiskService.searchMovies(query, 1, IdentityAiJudgeService.MAX_CANDIDATES);
            for (const doc of data?.docs || []) {
                const candidate = IdentityAiJudgeService.toCandidate(doc);
                if (candidate && !byId.has(candidate.kpId)) byId.set(candidate.kpId, candidate);
            }
            // The second search costs quota; skip it once the first found a close year.
            const hasCloseYear = [...byId.values()].some((candidate) => year && candidate.year && Math.abs(candidate.year - year) <= 1);
            if (index === 0 && byId.size >= 3 && hasCloseYear) break;
        }
        return [...byId.values()].slice(0, IdentityAiJudgeService.MAX_CANDIDATES);
    }

    async collectSource(item) {
        const source = {
            title: item.title || '',
            originalTitle: item.originalTitle || '',
            year: Number(item.year) || null,
            mediaType: item.mediaType === 'tv' ? 'tv' : 'movie',
            section: item.section || ''
        };
        if (this.tmdbService?.getIdentityFacts) {
            try {
                Object.assign(source, await this.tmdbService.getIdentityFacts(item.tmdbId, source.mediaType));
            } catch (error) {
                console.warn('[IdentityAiJudge] TMDB facts unavailable:', error?.message || error);
            }
        }
        return source;
    }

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
            AI_KEY_MISSING: 'Нет активного ключа DeepSeek. Добавьте его в «Ключи провайдеров».',
            AI_KEY_REJECTED: 'DeepSeek отклонил ключ. Проверьте его в «Ключи провайдеров».',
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

    /**
     * Full verdict for one queue item.
     * @returns {Promise<{verdict:string, kpId:number|null, confidence:number, reasons:string[], by:'rules'|'ai', model?:string, candidates:Array}>}
     */
    async judge(item, { model } = {}) {
        const settings = await this.getSettings();
        const candidates = await this.collectCandidates(item);
        const settled = this.prejudge(item, candidates);
        if (settled) return { ...settled, candidates };

        const source = await this.collectSource(item);
        const answer = await this._call({
            action: 'judge',
            model: model || settings.model,
            source,
            candidates: candidates.map(({ poster, isSeries, ...rest }) => rest)
        });
        if (!answer || typeof answer !== 'object') {
            throw IdentityAiJudgeService.error('AI_JUDGE_FAILED', IdentityAiJudgeService.describeError('AI_JUDGE_FAILED'));
        }
        await this.addUsage(answer.usage);
        const result = this.applyGates(item, candidates, {
            verdict: answer.verdict,
            kpId: Number(answer.kpId) || null,
            confidence: Number(answer.confidence) || 0,
            reasons: Array.isArray(answer.reasons) ? answer.reasons.map(String).slice(0, 3) : []
        });
        return { ...result, by: 'ai', model: answer.model || model || settings.model, candidates };
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = IdentityAiJudgeService;
}
if (typeof window !== 'undefined') {
    window.IdentityAiJudgeService = IdentityAiJudgeService;
}
