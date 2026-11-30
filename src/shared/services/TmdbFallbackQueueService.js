/**
 * Stores administrator-confirmed IMDb mappings separately from the queue of
 * incomplete KP responses. A mapping is the only additional source of an IMDb
 * ID accepted by the TMDB fallback.
 */
class TmdbFallbackQueueService {
    constructor(firebaseManagerInstance = null) {
        this.firebaseManager = firebaseManagerInstance;
        this.queueCollection = 'tmdbFallbackQueue';
        this.mappingCollection = 'tmdbMovieMappings';
    }

    get db() {
        return this.getFirebaseManager()?.db || null;
    }

    getFirebaseManager() {
        return this.firebaseManager ||
            (typeof firebaseManager !== 'undefined' ? firebaseManager : null);
    }

    static isValidImdbId(imdbId) {
        return typeof imdbId === 'string' && /^tt\d{7,10}$/i.test(imdbId.trim());
    }

    async getManualImdbId(kinopoiskId) {
        if (!this.db || !kinopoiskId) return null;

        try {
            const mapping = await this.db.collection(this.mappingCollection)
                .doc(String(kinopoiskId)).get();
            const imdbId = mapping.exists ? mapping.data()?.imdbId?.trim() : null;
            return TmdbFallbackQueueService.isValidImdbId(imdbId) ? imdbId : null;
        } catch (error) {
            console.warn('[TMDB fallback] Could not read manual IMDb mapping:', error.message);
            return null;
        }
    }

    async reportMissingImdb(movie) {
        const kinopoiskId = movie?.kinopoiskId;
        if (!this.db || !kinopoiskId || !this.getFirebaseManager()?.isAuthenticated?.()) return;

        try {
            const queueRef = this.db.collection(this.queueCollection).doc(String(kinopoiskId));
            const existing = await queueRef.get();
            if (existing.exists) return;

            await queueRef.set({
                kinopoiskId: Number(kinopoiskId),
                name: movie.name || '',
                alternativeName: movie.alternativeName || '',
                year: movie.year || null,
                posterUrl: movie.posterUrl || '',
                reason: 'missing_imdb_id',
                status: 'pending',
                reportedAt: firebase.firestore.FieldValue.serverTimestamp()
            });
            console.info('[TMDB fallback] queued for manual IMDb mapping:', { kinopoiskId });
        } catch (error) {
            // A concurrent report can win the create race; it is already queued.
            if (error.code !== 'permission-denied' && error.code !== 'already-exists') {
                console.warn('[TMDB fallback] Could not queue missing IMDb ID:', error.message);
            }
        }
    }

    async getPendingItems() {
        if (!this.db) return [];
        const snapshot = await this.db.collection(this.queueCollection)
            .where('status', '==', 'pending')
            .orderBy('reportedAt', 'desc')
            .get();
        return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    }

    /**
     * @param {Object} item - queue item with kinopoiskId
     * @param {string} imdbId - tt1234567
     * @param {string} adminId
     * @param {{tmdbId?:number, via?:string, confidence?:number}} [meta] - how the ID was found
     *   («Проверка ID»: 'kp' external IDs, 'rules' TMDB search, 'ai' DeepSeek, 'admin' by hand)
     */
    async saveManualMapping(item, imdbId, adminId, meta = {}) {
        const normalizedImdbId = imdbId?.trim();
        if (!TmdbFallbackQueueService.isValidImdbId(normalizedImdbId)) {
            throw new Error('IMDb ID must use the format tt1234567');
        }
        if (!this.db || !item?.kinopoiskId) throw new Error('Movie queue item is missing');

        const movieId = String(item.kinopoiskId);
        const provenance = {};
        if (Number.isSafeInteger(Number(meta.tmdbId)) && Number(meta.tmdbId) > 0) provenance.tmdbId = Number(meta.tmdbId);
        if (meta.via) provenance.resolvedVia = String(meta.via).slice(0, 16);
        if (Number.isFinite(Number(meta.confidence))) provenance.confidence = Number(meta.confidence);
        const batch = this.db.batch();
        batch.set(this.db.collection(this.mappingCollection).doc(movieId), {
            kinopoiskId: Number(item.kinopoiskId),
            imdbId: normalizedImdbId,
            ...provenance,
            confirmedBy: adminId,
            confirmedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        batch.set(this.db.collection(this.queueCollection).doc(movieId), {
            status: 'resolved',
            imdbId: normalizedImdbId,
            ...provenance,
            resolvedBy: adminId,
            resolvedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
        await batch.commit();
    }

    /**
     * Keep a film out of the «Проверка ID» queue until `days` pass (no IMDb page yet,
     * not on TMDB). It stays pending, so it comes back by itself.
     */
    async deferItem(kinopoiskId, days, note = null) {
        if (!this.db || !kinopoiskId) throw new Error('Movie queue item is missing');
        await this.db.collection(this.queueCollection).doc(String(kinopoiskId)).set({
            deferredUntil: Date.now() + days * 24 * 60 * 60 * 1000,
            ...(note ? { aiNote: TmdbFallbackQueueService.cleanNote(note) } : {})
        }, { merge: true });
    }

    /** Store the automatic check's last answer on a queue item. */
    async annotateItem(kinopoiskId, note) {
        if (!this.db || !kinopoiskId) throw new Error('Movie queue item is missing');
        await this.db.collection(this.queueCollection).doc(String(kinopoiskId)).set({
            aiNote: TmdbFallbackQueueService.cleanNote(note)
        }, { merge: true });
    }

    /** Fill a queue item that was reported without its name or year («Unknown Title»). */
    async updateFacts(kinopoiskId, facts) {
        if (!this.db || !kinopoiskId || !facts) return;
        const patch = {};
        if (facts.name) patch.name = String(facts.name).slice(0, 200);
        if (facts.alternativeName || facts.enName) patch.alternativeName = String(facts.alternativeName || facts.enName).slice(0, 200);
        if (Number(facts.year) > 0) patch.year = Number(facts.year);
        if (facts.posterUrl) patch.posterUrl = String(facts.posterUrl).slice(0, 500);
        if (!Object.keys(patch).length) return;
        await this.db.collection(this.queueCollection).doc(String(kinopoiskId)).set(patch, { merge: true });
    }

    static cleanNote(note) {
        return {
            verdict: String(note?.verdict || '').slice(0, 20),
            reason: String(note?.reason || '').slice(0, 200),
            model: String(note?.model || '').slice(0, 64),
            suggestion: Number.isSafeInteger(Number(note?.suggestion)) ? Number(note.suggestion) : null,
            at: Date.now()
        };
    }
}

if (typeof window !== 'undefined') {
    window.TmdbFallbackQueueService = TmdbFallbackQueueService;
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = TmdbFallbackQueueService;
}
