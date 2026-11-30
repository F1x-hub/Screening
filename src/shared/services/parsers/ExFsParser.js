/**
 * ExFsParser - Parser for ex-fs.net streaming source.
 * Searches for movies and extracts video player sources.
 * Parser for ex-fs.net streaming source.
 * 
 * @extends BaseParserService
 */
class ExFsParser extends BaseParserService {
    constructor() {
        super({
            id: 'exfs',
            name: 'Ex-FS',
            baseUrl: 'https://ex-fs.net',
            // The film's page on the site, kept across page loads (never its streams).
            persistentSearchTTL: 12 * 60 * 60 * 1000
        });
    }

    getPlayerType() {
        return 'video';
    }

    // ─── BaseParserService Contract ───────────────────────────────────

    /**
     * Search for a movie by title and year.
     * The site lists 30 results per page, newest first, so an older title with
     * a common name («Начало», 2010) can sit several pages deep. Later pages are
     * read only while no strong match (same title, year within one) is found,
     * at most `ExFsParser.MAX_SEARCH_PAGES`.
     * @param {string} title - Movie title (Russian preferred)
     * @param {string|number|null} year - Movie year
     * @returns {Promise<SearchResult|null>}
     */
    async search(title, year, options = {}) {
        try {
            const targetYear = year ? year.toString() : null;
            const mediaType = options?.mediaType || null;
            const matches = [];
            let best = null;

            for (let page = 1; page <= ExFsParser.MAX_SEARCH_PAGES; page += 1) {
                let html;
                try {
                    html = await this.fetchSearchPage(title, page);
                } catch (error) {
                    // The first page decides whether the site answers at all; a
                    // failed later page keeps what the earlier ones found.
                    if (page === 1) throw error;
                    console.warn(`[${this.name}] Search page ${page} failed; keeping earlier results`);
                    break;
                }
                // A page with none of the site's search markup (a challenge, a stub, a
                // redesign) means the parser no longer reads the site, not "no such film".
                if (page === 1 && !ExFsParser.looksLikeSearchPage(html)) {
                    throw BaseParserService.searchFailure('markup', `${this.name} answered a page without its search markup`);
                }
                const pageResult = this.parseSearchPage(html, title);
                matches.push(...pageResult.matches);
                best = this.pickSearchResult(matches, title, targetYear, mediaType);
                if (best && this.isStrongSearchMatch(best, title, targetYear)) break;
                if (!pageResult.hasNextPage) break;
            }

            if (best) {
                best.parserId = this.id;
            }
            return best;

        } catch (error) {
            console.error(`[${this.name}] Search error:`, error);
            throw error;
        }
    }

    /** Whether an answer is the site's own DLE page: result cards, the content block or its search form. */
    static looksLikeSearchPage(html) {
        return /dle-content|srx-|SeaRchresult|do=search|name=["']?story/i.test(String(html || ''));
    }

    /** Upper bound of search pages read for one title (30 results each). */
    static get MAX_SEARCH_PAGES() {
        return 5;
    }

    /**
     * Fetch one page of the site search (DLE `search_start`, 1-based).
     * @param {string} title
     * @param {number} page
     * @returns {Promise<string>}
     */
    async fetchSearchPage(title, page = 1) {
        const formData = new FormData();
        formData.append('do', 'search');
        formData.append('subaction', 'search');
        if (page > 1) {
            formData.append('search_start', String(page));
            formData.append('full_search', '0');
            formData.append('result_from', String((page - 1) * 30 + 1));
        }
        formData.append('story', title);

        const searchUrl = `${this.baseUrl}/index.php?do=search`;
        const perf = typeof window !== 'undefined' ? window.MovieDetailsPerf : null;
        const request = () => this.fetchWithTimeout(searchUrl, {
            method: 'POST',
            body: formData
        });
        const response = perf
            ? await perf.trackRequest('EXFS_SEARCH', { purpose: page > 1 ? `search-page-${page}` : 'search', url: searchUrl }, request)
            : await request();

        if (!response.ok) {
            throw new Error(`Search failed: ${response.status}`);
        }
        return response.text();
    }

    /**
     * Same title (ignoring punctuation and case) and, when the year is known,
     * a year within one: no later search page can do better.
     */
    isStrongSearchMatch(candidate, targetTitle, targetYear) {
        if (!candidate) return false;
        const target = BaseParserService.compactTitle(targetTitle);
        const sameTitle = String(candidate.title || '').split(/\s+\/\s+/)
            .some(part => BaseParserService.compactTitle(part) === target);
        if (!sameTitle) return false;
        const year = Number.parseInt(targetYear, 10);
        if (!Number.isFinite(year)) return true;
        const found = Number.parseInt(candidate.year, 10);
        return Number.isFinite(found) && Math.abs(found - year) <= 1;
    }

    /**
     * Whether a result's section fits the requested media type. Ex-FS keeps
     * films under `/film/` and series under `/serials/` and `/tv-show/`;
     * cartoons (`/multfilm/`) and anything else are accepted for every type.
     */
    isSearchResultCompatible(result, mediaType) {
        const url = String(result?.url || '');
        if (!mediaType || !url) return true;
        if (this.isSeriesMediaType(mediaType)) return !/\/film\//.test(url);
        if (/^(?:movie|film)$/i.test(String(mediaType))) return !/\/(?:serials|tv-show)\//.test(url);
        return true;
    }

    /**
     * Get video sources from a search result.
     * @param {SearchResult} searchResult - Result from search()
     * @returns {Promise<Array<VideoSource>>}
     */
    async getVideoSources(searchResult) {
        try {
            const url = typeof searchResult === 'string' ? searchResult : searchResult.url;
            const perf = typeof window !== 'undefined' ? window.MovieDetailsPerf : null;
            const request = () => this.fetchWithTimeout(url);
            const response = perf ? await perf.trackRequest('EXFS_SOURCE', { purpose: 'getVideoSources', url }, request) : await request();
            if (!response.ok) {
                throw new Error(`Failed to load movie page: ${response.status}`);
            }

            const html = await response.text();
            return this.parseMoviePage(html);

        } catch (error) {
            console.error(`[${this.name}] getVideoSources error:`, error);
            throw error;
        }
    }

    // ─── Internal Parsing Methods ─────────────────────────────────────

    /**
     * Parse search results HTML to find the best matching movie
     */
    parseSearchResults(html, targetTitle, targetYear, mediaType = null) {
        const { matches } = this.parseSearchPage(html, targetTitle);
        return this.pickSearchResult(matches, targetTitle, targetYear, mediaType);
    }

    /**
     * Rank title matches of the requested media type and drop a best match
     * that is another film. A wrong-year best match is a different film (a
     * remake or a namesake) even with an identical title; only series may
     * differ by year.
     */
    pickSearchResult(matches, targetTitle, targetYear, mediaType = null) {
        const compatible = matches.filter(match => this.isSearchResultCompatible(match, mediaType));
        const best = this.rankTitleMatches(compatible, targetTitle, targetYear);
        if (!best) return null;
        if (BaseParserService.hasYearDivergence(best, targetYear)
            && !(this.isSeriesMediaType(mediaType) && BaseParserService.compactTitle(best.title) === BaseParserService.compactTitle(targetTitle))) {
            return null;
        }
        return { ...best };
    }

    /**
     * Read one search page: its title matches (whole-word, shared
     * `isTitleMatch`) and whether the site offers a next page.
     * Current markup: `.srx-item` cards with `.srx-title a` and the year in
     * `.srx-meta a[href*="/year/"]` or `.CardYear`. The older
     * `.SeaRchresultPost` layout and a plain link scan remain as fallbacks.
     * @returns {{ matches: Array<Object>, hasNextPage: boolean }}
     */
    parseSearchPage(html, targetTitle) {
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');

        const contentArea = doc.querySelector('#dle-content') || doc.body;
        const matches = [];
        const seenUrls = new Set();
        const pushMatch = (titleText, href, foundYear) => {
            const url = this.resolveProviderUrl(href);
            if (!url || seenUrls.has(url) || !this.isTitleMatch(titleText, targetTitle)) return;
            seenUrls.add(url);
            matches.push({
                title: titleText,
                url,
                year: foundYear,
                parserId: this.id,
                source: this.id
            });
        };
        const findYear = text => {
            const yearMatch = String(text || '').match(/\b(19|20)\d{2}\b/);
            return yearMatch ? yearMatch[0] : null;
        };

        const cards = contentArea.querySelectorAll('.srx-item');
        const searchResultPosts = contentArea.querySelectorAll('.SeaRchresultPost');

        if (cards.length > 0) {
            for (const card of cards) {
                const titleLink = card.querySelector('.srx-title a');
                if (!titleLink) continue;
                const yearText = card.querySelector('.srx-meta a[href*="/year/"]')?.textContent
                    || card.querySelector('.CardYear')?.textContent
                    || '';
                pushMatch(titleLink.textContent.trim(), titleLink.getAttribute('href'), findYear(yearText));
            }
        } else if (searchResultPosts.length > 0) {
            for (const post of searchResultPosts) {
                const titleLink = post.querySelector('.SeaRchresultPostTitle a');
                if (!titleLink) continue;
                const infoDiv = post.querySelector('.SeaRchresultPostInfo');
                pushMatch(titleLink.textContent.trim(), titleLink.getAttribute('href'), findYear(infoDiv?.textContent));
            }
        } else {
            const links = Array.from(contentArea.querySelectorAll('a'));
            const movieLinks = links.filter(link => {
                const href = link.getAttribute('href') || '';
                return href.includes('/film/') || href.includes('/serials/') || href.includes('/multfilm/');
            });
            
            for (const link of movieLinks) {
                const titleElement = link.querySelector('h2, h3, .title') || link;
                const titleText = titleElement.textContent.trim();
                
                if (this.isTitleMatch(titleText, targetTitle)) {
                    let yearMatch = link.textContent.match(/\b(19|20)\d{2}\b/);
                    
                    if (!yearMatch) {
                        let parent = link.parentElement;
                        for (let i = 0; i < 3; i++) {
                            if (!parent) break;
                            const parentText = parent.textContent || '';
                            yearMatch = parentText.match(/\b(19|20)\d{2}\b/);
                            if (yearMatch) break;
                            parent = parent.parentElement;
                        }
                    }

                    const foundYear = yearMatch ? yearMatch[0] : null;

                    const url = this.resolveProviderUrl(link.getAttribute('href'));
                    if (!url) continue;
                    matches.push({
                        title: titleText,
                        url,
                        year: foundYear,
                        parserId: this.id,
                        source: this.id
                    });
                }
            }
        }

        return { matches, hasNextPage: ExFsParser.hasNextSearchPage(doc) };
    }

    /**
     * Whether a search page links a following one: DLE's «Вперед» link
     * (`#nextlink`), or a result count («найдено 95 … 1 - 30») past this page.
     */
    static hasNextSearchPage(doc) {
        if (doc.querySelector('#nextlink, .nav-next a')) return true;
        const countText = doc.querySelector('.srx-count')?.textContent || '';
        const count = countText.match(/(\d+)\D+(\d+)\s*-\s*(\d+)/);
        return Boolean(count && Number(count[3]) < Number(count[1]));
    }

    /**
     * Resolve a scraped href against the provider site. Reading `a.href` from a
     * DOMParser document would resolve a relative link against the extension
     * page (chrome-extension://…) instead.
     * @param {string|null} href
     * @returns {string|null}
     */
    resolveProviderUrl(href) {
        const value = String(href || '').trim();
        if (!value || value.startsWith('#') || /^javascript:/i.test(value)) return null;
        try {
            const resolved = new URL(value, this.baseUrl);
            return ['http:', 'https:'].includes(resolved.protocol) ? resolved.href : null;
        } catch {
            return null;
        }
    }

    /**
     * Parse movie page HTML to extract video players
     */
    parseMoviePage(html) {
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');
        const players = [];

        const tabContent = doc.querySelector('.tab-content');
        if (!tabContent) return players;

        const panes = tabContent.querySelectorAll('.tab-pane');

        // Check for video tags (raw sources)
        const videoTags = tabContent.querySelectorAll('video');
        videoTags.forEach(video => {
            const src = video.src || (video.querySelector('source') ? video.querySelector('source').src : null);
            if (src) {
                let name = 'Direct Video';
                const pane = video.closest('.tab-pane');
                if (pane) {
                     const tabLink = doc.querySelector(`.nav-tabs a[href="#${pane.id}"]`);
                     if (tabLink) name = tabLink.textContent.trim();
                }
                
                // Filter: Only allow 'Плеер Full HD'
                if (name === 'Плеер Full HD') {
                    name = 'Ex-FS';
                    players.push({ name, url: src, type: 'video' });
                }
            }
        });

        // Check for iframes. The 'Плеер Full HD' tab stays the primary source.
        // Other tabs are kept only as lower-priority fallbacks when they embed
        // a provider the extension supports in-frame; trailers and unknown
        // players are skipped.
        const fallbackPlayers = [];
        panes.forEach((pane) => {
            const iframe = pane.querySelector('iframe');
            if (iframe && iframe.src) {
                let name = 'Player';
                const id = pane.id;
                const tabLink = doc.querySelector(`.nav-tabs a[href="#${id}"]`);
                if (tabLink) name = tabLink.textContent.trim();

                if (name === 'Плеер Full HD') {
                    players.push({ name: 'Ex-FS', url: iframe.src, type: 'iframe' });
                } else if (!/трейлер|тизер|trailer/i.test(name)
                    && ExFsParser.isSupportedProviderFrameUrl(iframe.src)) {
                    fallbackPlayers.push({ name: 'Ex-FS', url: iframe.src, type: 'iframe' });
                }
            }
        });

        const knownUrls = new Set(players.map(player => player.url));
        fallbackPlayers.forEach(player => {
            if (knownUrls.has(player.url)) return;
            knownUrls.add(player.url);
            players.push(player);
        });

        return players;
    }

    // ─── Extended Methods (beyond base contract) ──────────────────────

    /**
     * Get full movie details from a page URL.
     * This is an Ex-FS specific method, not part of the parser contract.
     * @param {string} url - Movie page URL
     * @returns {Promise<Object>} Movie object with details
     */
    async getMovieDetails(url) {
        try {
            const response = await this.fetchWithTimeout(url);
            if (!response.ok) throw new Error('Failed to load page');
            const html = await response.text();
            
            const details = this.extractMovieDetails(html, url);
            const players = this.parseMoviePage(html);
            
            if (players && players.length > 0) {
                details.videoSources = players;
                const isSeries = players.some(p => p.type === 'iframe' && p.url.includes('season='));
                if (isSeries) details.isSeries = true;
            } else {
                details.videoSources = [];
            }
            
            return details;
        } catch (error) {
            console.error(`[${this.name}] Error in getMovieDetails:`, error);
            throw error;
        }
    }

    /**
     * Extract metadata from movie page HTML
     */
    extractMovieDetails(html, url) {
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');
        
        const movie = {
            kinopoiskId: null,
            webUrl: url,
            source: 'ex-fs',
            posterUrl: '',
            nameRu: '',
            nameEn: '',
            description: '',
            year: '',
            countries: [],
            genres: [],
            ratingKinopoisk: 0,
            ratingImdb: 0
        };

        // 1. Title
        const titleEl = doc.querySelector('.view-caption') || doc.querySelector('h1');
        if (titleEl) {
            let titleText = titleEl.textContent.trim();
            titleText = titleText.replace(/смотреть онлайн/i, '').trim();
            const parts = titleText.split(' / ');
            movie.nameRu = parts[0].trim();
            if (parts.length > 1) movie.nameEn = parts[1].trim();
        }

        // 1.1 Original Title
        if (!movie.nameEn) {
            const titleEnEl = doc.querySelector('.view-caption2');
            if (titleEnEl) {
                let titleEnText = titleEnEl.textContent.trim();
                titleEnText = titleEnText.replace(/watch online/i, '').trim();
                movie.nameEn = titleEnText;
            }
        }

        // 2. Poster
        const posterImg = doc.querySelector('.movieListPosterWrapper img, .FullstoryFormLeft img, .FullPostPoster img, .poster img, img[itemprop="image"]');
        if (posterImg) {
            let src = posterImg.getAttribute('src');
            if (src) {
                if (src.startsWith('/')) src = this.baseUrl + src;
                movie.posterUrl = src;
            }
        }

        // 3. Description
        const descEl = doc.querySelector('.FullstorySubFormText, .FullPostDescription, .description, [itemprop="description"]');
        if (descEl) movie.description = descEl.textContent.trim();

        // 4. Ratings
        const kpEl = doc.querySelector('.in_name_kp');
        if (kpEl) movie.ratingKinopoisk = parseFloat(kpEl.textContent.trim()) || 0;

        const imdbEl = doc.querySelector('.in_name_imdb');
        if (imdbEl) movie.ratingImdb = parseFloat(imdbEl.textContent.trim()) || 0;

        // 5. Metadata fields
        const infoBlock = doc.querySelector('.FullstoryInfo');
        if (infoBlock) {
            const titles = infoBlock.querySelectorAll('.FullstoryInfoTitle');
            titles.forEach(titleNode => {
                const label = titleNode.textContent.trim().toLowerCase();
                const contentNode = titleNode.nextElementSibling;
                
                if (contentNode) {
                    const text = contentNode.textContent.trim();
                    if (label.includes('год')) {
                         const yearMatch = text.match(/\d{4}/);
                         if (yearMatch) movie.year = parseInt(yearMatch[0]);
                    } else if (label.includes('страна')) {
                        movie.countries = text.split(',').map(c => c.trim()).filter(c => c).map(c => ({ country: c }));
                    } else if (label.includes('жанр')) {
                        movie.genres = text.split(',').map(g => g.trim()).filter(g => g).map(g => ({ genre: g }));
                    } else if (label.includes('время')) {
                        movie.filmLength = text;
                    } else if (label.includes('качество')) {
                        movie.quality = text;
                    }
                }
            });
        }
        
        // Fallback
        if (!infoBlock && !movie.year) {
             const oldInfoBlock = doc.querySelector('.FullPostInfo, .info, .solor-info');
             if (oldInfoBlock) {
                const text = oldInfoBlock.textContent;
                if (!movie.ratingKinopoisk) {
                    const kpMatch = text.match(/(?:кп|кинопоиск)\s*:?\s*(\d+(\.\d+)?)/i);
                    if (kpMatch) movie.ratingKinopoisk = parseFloat(kpMatch[1]);
                }
                if (!movie.ratingImdb) {
                     const imdbMatch = text.match(/(?:imdb|имдб)\s*:?\s*(\d+(\.\d+)?)/i);
                     if (imdbMatch) movie.ratingImdb = parseFloat(imdbMatch[1]);
                }
                const yearMatch = text.match(/(?:год|year)\s*:?\s*(\d{4})/i);
                if (yearMatch) movie.year = parseInt(yearMatch[1]);
             }
        }

        // 6. Crew
        movie.persons = [];
        const crewBlocks = doc.querySelectorAll('.TabDopInfoBlockOne');
        crewBlocks.forEach(block => {
            const titleNode = block.querySelector('.TabDopInfoBlockOneTitle');
            if (titleNode) {
                const title = titleNode.textContent.trim().toLowerCase();
                const links = block.querySelectorAll('a');
                
                let profession = '';
                if (title.includes('режиссер')) profession = 'DIRECTOR';
                else if (title.includes('продюсер')) profession = 'PRODUCER';
                else if (title.includes('сценарист')) profession = 'WRITER';
                else if (title.includes('оператор')) profession = 'OPERATOR';
                else if (title.includes('композитор')) profession = 'COMPOSER';
                else if (title.includes('художник')) profession = 'DESIGNER';
                else if (title.includes('монтажер')) profession = 'EDITOR';
                else if (title.includes('актер') || title.includes('ролях')) profession = 'ACTOR';

                if (profession) {
                    links.forEach(link => {
                         movie.persons.push({ name: link.textContent.trim(), enProfession: profession });
                    });
                }
            }
        });

        // 6.1 Actors
        const actorBlock = doc.querySelector('.FullstoryKadrFormAc');
        if (actorBlock) {
             const actorLinks = actorBlock.querySelectorAll('.MiniPostNameActors');
             actorLinks.forEach(link => {
                 const name = link.textContent.trim();
                 let photoUrl = null;
                 const prevLink = link.previousElementSibling;
                 if (prevLink && prevLink.tagName === 'A') {
                     const img = prevLink.querySelector('img');
                     if (img) {
                         const src = img.getAttribute('src');
                         if (src) photoUrl = src.startsWith('/') ? this.baseUrl + src : src;
                     }
                 }
                 movie.persons.push({ name, enProfession: 'ACTOR', photo: photoUrl });
             });
        }

        // 7. Frames
        movie.frames = [];
        const framesBlock = doc.querySelector('.FullstoryKadrFormImg');
        if (framesBlock) {
            const frameLinks = framesBlock.querySelectorAll('a.lightbox');
            frameLinks.forEach(link => {
                let href = link.getAttribute('href');
                if (href) {
                     if (href.startsWith('/')) href = this.baseUrl + href;
                     movie.frames.push({ url: href });
                }
            });
        }

        // 8. Budget and Fees
        movie.budget = null;
        movie.fees = {};
        const financeBlocks = doc.querySelectorAll('.TabDopInfoBlockToo');
        financeBlocks.forEach(block => {
            const titleNode = block.querySelector('.TabDopInfoBlockTooTitle');
            if (titleNode) {
                const title = titleNode.textContent.trim().toLowerCase();
                const clone = block.cloneNode(true);
                const cloneTitle = clone.querySelector('.TabDopInfoBlockTooTitle');
                if (cloneTitle) cloneTitle.remove();
                let valueText = clone.textContent.trim();

                const parseCurrency = (str) => {
                    if (str.includes('=')) str = str.split('=').pop().trim();
                    let currency = 'USD';
                    if (str.includes('€')) currency = 'EUR';
                    else if (str.includes('₽') || str.includes('руб')) currency = 'RUB';
                    const numStr = str.replace(/[^\d]/g, '');
                    const value = parseInt(numStr);
                    return value ? { value, currency } : null;
                };

                if (title.includes('бюджет')) movie.budget = parseCurrency(valueText);
                else if (title.includes('сборы в мире')) movie.fees.world = parseCurrency(valueText);
                else if (title.includes('сборы в сша')) movie.fees.usa = parseCurrency(valueText);
                else if (title.includes('сборы в рф') || title.includes('сборы в россии')) movie.fees.russia = parseCurrency(valueText);
            }
        });

        // Deduplicate persons
        const uniquePersons = new Map();
        movie.persons.forEach(p => {
            const key = `${p.enProfession}-${p.name}`;
            const existing = uniquePersons.get(key);
            if (!existing || (p.photo && !existing.photo)) uniquePersons.set(key, p);
        });
        movie.persons = Array.from(uniquePersons.values());

        if (!movie.ratingKinopoisk) movie.ratingKinopoisk = 0;
        if (!movie.ratingImdb) movie.ratingImdb = 0;

        return movie;
    }
}

// Export — backward compatible
if (typeof window !== 'undefined') {
    window.ExFsParser = ExFsParser;

}
