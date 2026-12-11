/**
 * HomePopularityRanker - turns several popularity charts into one Home ranking.
 *
 * A chart is an ordered list of title keys (`movie:<tmdbId>` / `tv:<tmdbId>`). Each
 * chart votes for a title with `weight * K / (K + place - 1)` (reciprocal rank
 * fusion), so a title several charts agree on beats the leader of one chart, and
 * a chart's own scale (views, members, TMDB's activity score) never matters.
 * The sum is multiplied by freshness: what people watch now outranks a classic
 * that keeps a place in one chart.
 *
 * Pure functions only: no network, no storage, no DOM.
 */
const HomePopularityRanker = (() => {
    const RRF_K = 10;
    const DAY_MS = 24 * 60 * 60 * 1000;
    const HTML_ENTITIES = Object.freeze({ amp: '&', quot: '"', apos: '\'', lt: '<', gt: '>', nbsp: ' ', laquo: '«', raquo: '»' });

    /**
     * @param {string} text
     * @returns {string}
     */
    function decodeEntities(text) {
        return String(text ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
            if (code[0] !== '#') return HTML_ENTITIES[code.toLowerCase()] ?? match;
            const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
            return Number.isFinite(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
        });
    }

    /**
     * A title as charts and TMDB can both spell it: lower case, no accents
     * (so «ё» equals «е»), no punctuation.
     * @param {string} text
     * @returns {string}
     */
    function normalizeTitle(text) {
        return decodeEntities(text)
            .normalize('NFKD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^\p{L}\p{N}]+/gu, ' ')
            .trim();
    }

    /**
     * Sites list alternative titles as «A / B»; each part is a title of its own.
     * @param {string|string[]} value
     * @returns {string[]} normalized, unique, non-empty
     */
    function titleVariants(value) {
        const parts = (Array.isArray(value) ? value : [value])
            .flatMap(entry => decodeEntities(entry).split(/\s+\/\s+/));
        return [...new Set(parts.map(normalizeTitle).filter(Boolean))];
    }

    function yearOf(item) {
        const year = Number(item?.year) || Number(String(item?.releaseDate || item?.release_date || item?.first_air_date || '').slice(0, 4));
        return Number.isInteger(year) && year > 1800 ? year : 0;
    }

    /**
     * How well a title matches a chart row: 0 no match, 1 one title agrees,
     * 2 the localized and the original title both agree. Years must be known
     * on both sides and within the tolerance; names alone never match.
     */
    function matchStrength(row, localized, originals, year, yearTolerance) {
        const rowYear = Number(row?.year) || 0;
        if (!rowYear || !year || Math.abs(rowYear - year) > yearTolerance) return 0;
        const rowTitles = new Set([...titleVariants(row.titles || []), ...titleVariants(row.originals || [])]);
        if (rowTitles.size === 0) return 0;
        const hit = values => titleVariants(values.filter(Boolean)).some(title => rowTitles.has(title));
        return (hit(localized) ? 1 : 0) + (hit(originals) ? 1 : 0);
    }

    function pickBest(row, entries) {
        const rowYear = Number(row?.year) || 0;
        let best = null;
        for (const entry of entries) {
            if (entry.strength === 0) continue;
            const better = !best
                || entry.strength > best.strength
                || (entry.strength === best.strength && (entry.year === rowYear) && best.year !== rowYear)
                || (entry.strength === best.strength && (entry.year === rowYear) === (best.year === rowYear) && entry.votes > best.votes);
            if (better) best = entry;
        }
        return best ? best.value : null;
    }

    /**
     * Find the card a chart row is about among cards already loaded.
     * @param {{titles: string[], originals: string[], year: number}} row
     * @param {Object[]} candidates - normalized TMDB items
     * @param {{yearTolerance?: number}} [options]
     * @returns {Object|null}
     */
    function matchChartRow(row, candidates = [], { yearTolerance = 1 } = {}) {
        return pickBest(row, candidates.map(item => ({
            value: item,
            year: yearOf(item),
            votes: Number(item?.voteCount ?? item?.vote_count) || 0,
            strength: matchStrength(
                row,
                [item?.name, item?.title, item?.searchTitle],
                [item?.alternativeName, item?.englishTitle, item?.originalTitle],
                yearOf(item),
                yearTolerance
            )
        })));
    }

    /**
     * Choose the TMDB search result a chart row is about, or none: a result
     * needs a poster, the row's year and one of its titles, exactly.
     * @param {{titles: string[], originals: string[], year: number}} row
     * @param {Object[]} results - raw TMDB search results
     * @param {{yearTolerance?: number}} [options]
     * @returns {Object|null}
     */
    function pickSearchResult(row, results = [], { yearTolerance = 1 } = {}) {
        return pickBest(row, results
            .filter(result => result?.id && !result.adult && result.poster_path)
            .map(result => {
                const year = Number(String(result.release_date || result.first_air_date || '').slice(0, 4)) || 0;
                return {
                    value: result,
                    year,
                    votes: Number(result.vote_count) || 0,
                    strength: matchStrength(row, [result.title, result.name], [result.original_title, result.original_name], year, yearTolerance)
                };
            }));
    }

    /**
     * How much of its chart score a title keeps, by age.
     * Films fade: 4 months at full weight, then 0.85 up to a year, 0.6 up to two
     * and 0.4 after. Series are watched while they air, so a series somebody is
     * provably watching (`viewed`, or a labelled airing season) keeps everything
     * and others fade only a little.
     * @param {Object} item
     * @param {{now?: number, viewed?: boolean}} [options]
     * @returns {number} 0..1
     */
    function freshness(item, { now = Date.now(), viewed = false } = {}) {
        const isTv = item?.mediaType === 'tv';
        if (isTv && (viewed || item?.airingStatus)) return 1;
        const date = item?.releaseDate || item?.release_date || item?.first_air_date || '';
        let started = date ? Date.parse(date) : NaN;
        if (!Number.isFinite(started)) {
            const year = yearOf(item);
            started = year ? Date.UTC(year, 6, 1) : NaN;
        }
        if (!Number.isFinite(started)) return 0.7;
        const ageDays = (now - started) / DAY_MS;
        if (isTv) return ageDays <= 365 ? 1 : (ageDays <= 3 * 365 ? 0.85 : 0.7);
        if (ageDays <= 120) return 1;
        if (ageDays <= 365) return 0.85;
        if (ageDays <= 2 * 365) return 0.6;
        return 0.4;
    }

    /**
     * Merge charts into one order.
     * @param {Object} input
     * @param {Map<string, Object>} input.candidates - title key -> item
     * @param {Array<{name: string, weight: number, keys: Array<string|null>, filler?: boolean, depth?: number, audience?: boolean}>} input.signals
     *   Charts, each in its own order; a `null` keeps the place of a row that
     *   matched no title. `filler` charts only fill the places the others leave:
     *   a title seen by a real chart always stands above a filler-only title.
     *   `depth` is how many places of a chart are a chart: below it the list is
     *   its long tail (evergreen titles sit there for years) and counts as filler.
     *   `audience` marks a chart of a real audience (views, list members)
     *   rather than of activity on TMDB.
     * @param {(item: Object, info: {sources: string[], charted: boolean, fillerOnly: boolean}) => boolean} [input.accept]
     * @param {number} [input.limit]
     * @param {number} [input.now]
     * @returns {Array<{key: string, item: Object, score: number, sources: string[], fillerOnly: boolean}>}
     */
    function rank({ candidates, signals = [], accept = null, limit = Infinity, now = Date.now() }) {
        const entries = new Map();
        for (const signal of signals) {
            const weight = Number(signal?.weight) || 0;
            const seen = new Set();
            (Array.isArray(signal?.keys) ? signal.keys : []).forEach((key, index) => {
                if (!key || seen.has(key) || !candidates.has(key)) return;
                seen.add(key);
                let entry = entries.get(key);
                if (!entry) {
                    entry = { key, item: candidates.get(key), primary: 0, filler: 0, sources: [], viewed: false };
                    entries.set(key, entry);
                }
                const vote = weight * RRF_K / (RRF_K + index);
                if (signal.filler || (signal.depth > 0 && index >= signal.depth)) {
                    entry.filler = Math.max(entry.filler, vote);
                } else {
                    entry.primary += vote;
                    entry.sources.push(signal.name);
                    if (signal.audience) entry.viewed = true;
                }
            });
        }

        const ranked = [];
        for (const entry of entries.values()) {
            const fillerOnly = entry.sources.length === 0;
            const info = { sources: entry.sources, charted: entry.viewed, fillerOnly };
            if (accept && !accept(entry.item, info)) continue;
            const base = fillerOnly ? entry.filler : entry.primary;
            ranked.push({
                key: entry.key,
                item: entry.item,
                score: base * freshness(entry.item, { now, viewed: entry.viewed }),
                sources: entry.sources,
                fillerOnly
            });
        }
        ranked.sort((a, b) => (a.fillerOnly - b.fillerOnly)
            || (b.score - a.score)
            || ((Number(b.item?.voteCount) || 0) - (Number(a.item?.voteCount) || 0)));
        return Number.isFinite(limit) ? ranked.slice(0, limit) : ranked;
    }

    return Object.freeze({ RRF_K, decodeEntities, normalizeTitle, titleVariants, matchChartRow, pickSearchResult, freshness, rank });
})();

if (typeof module !== 'undefined' && module.exports) {
    module.exports = HomePopularityRanker;
}
if (typeof window !== 'undefined') {
    window.HomePopularityRanker = HomePopularityRanker;
}
