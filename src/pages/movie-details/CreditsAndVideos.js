/**
 * Credits and media on Movie Details: cast and crew, the actors tab and actor ages,
 * the awards and facts tabs, frames, videos and the trailer dialog, and the soundtrack.
 *
 * Strangler step: methods moved verbatim from movie-details.js and installed onto
 * MovieDetailsManager.prototype by installMovieDetailsCreditsAndVideos(); they reach page state
 * and helpers through `this`. Uses the global `i18n` that I18n.js assigns to window.
 */
(function (global) {
'use strict';

// The page class, for its static members; set by the installer.
let MovieDetailsManager = null;

class MovieDetailsCreditsAndVideosMethods {
    async loadSoundtrack(movie) {
        const movieId = movie?.kinopoiskId;
        const settle = (state) => {
            if (String(this.selectedMovie?.kinopoiskId || '') !== String(movieId || '')) return;
            const snapshot = this.getRenderEnrichmentSnapshot(movieId);
            if (snapshot) snapshot.soundtrack = state;
            this.renderSoundtrackState(state);
        };

        // Lazy-load SpotifyService if not yet loaded
        if (!this.spotifyService) {
            try {
                await LazyLoader.loadScript('../../shared/config/spotify.config.js');
                await LazyLoader.loadScript('../../shared/services/SpotifyService.js');
                if (typeof SpotifyService === 'undefined') throw new Error('SpotifyService is not defined');
                this.spotifyService = new SpotifyService();
            } catch (e) {
                console.warn('[MovieDetails] Failed to load SpotifyService:', e.message);
                settle({ status: 'error' });
                return;
            }
        }

        try {
            // Priority: originalName (native) > alternativeName (usually English) > enName > name (Russian)
            const searchTitle = movie.originalName || movie.alternativeName || movie.enName || movie.name;
            const uri = await this.spotifyService.searchSoundtrack(searchTitle, movie.year);
            if (!uri) {
                settle({ status: 'missing' });
                return;
            }
            const embedUrl = this.getSafeWebUrl(this.spotifyService.getEmbedUrl(uri));
            if (!embedUrl) throw new Error('Spotify returned an unsupported embed URL');
            settle({ status: 'found', embedUrl });
        } catch (error) {
            console.error('Error loading soundtrack:', error);
            settle({ status: 'error' });
        }
    }

    renderSoundtrackState(state) {
        const container = document.getElementById('soundtrackContainer');
        if (!container || !state) return;

        if (state.status === 'found' && state.embedUrl) {
            const frame = document.createElement('iframe');
            frame.src = state.embedUrl;
            frame.width = '100%';
            frame.height = '380';
            frame.setAttribute('frameborder', '0');
            frame.setAttribute('allow', 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture');
            frame.loading = 'lazy';
            frame.title = 'Spotify';
            container.replaceChildren(frame);
            return;
        }

        const placeholder = document.createElement('span');
        placeholder.className = 'soundtrack-placeholder';
        placeholder.textContent = state.status === 'missing' ? 'Саундтрек не найден' : 'Саундтрек недоступен';
        container.replaceChildren(placeholder);
    }

    /**
     * Resolve cast credits with canonical preference and legacy fallback adapter.
     * @param {Object} movie 
     * @returns {Array<Object>}
     */
    getMovieCast(movie) {
        if (!movie || typeof movie !== 'object') return [];
        // The whole credited cast, as MediaAggregatorService.MAX_CAST keeps it: a cut
        // at 30 hid people whose own page lists this title.
        const castLimit = 150;

        // 1. Canonical credits.cast
        if (Array.isArray(movie.credits?.cast) && movie.credits.cast.length > 0) {
            return [...movie.credits.cast]
                .sort((a, b) => (a.order ?? 999) - (b.order ?? 999))
                .slice(0, castLimit);
        }

        // 2. Legacy movie.persons fallback
        if (Array.isArray(movie.persons) && movie.persons.length > 0) {
            const legacyActors = movie.persons
                .filter(p => p && (p.enProfession || '').toUpperCase() === 'ACTOR')
                .filter(p => p.name || p.enName)
                .slice(0, castLimit);

            if (legacyActors.length > 0) {
                return legacyActors.map((p, idx) => ({
                    id: p.id ? `kp:${p.id}` : `cast:${idx}`,
                    kpPersonId: p.id ? Number(p.id) : null,
                    tmdbPersonId: null,
                    name: (p.name || p.enName || '').trim(),
                    originalName: p.enName ? String(p.enName).trim() : null,
                    photoUrl: p.photo || null,
                    role: 'ACTOR',
                    character: p.description ? String(p.description).trim() : null,
                    job: 'Actor',
                    department: 'Acting',
                    order: idx,
                    providerSource: 'KP'
                }));
            }
        }

        // 3. Legacy movie.tmdbCredits fallback
        if (Array.isArray(movie.tmdbCredits?.cast) && movie.tmdbCredits.cast.length > 0) {
            const validTmdb = movie.tmdbCredits.cast
                .filter(p => p && (p.name || p.original_name || p.originalName))
                .slice(0, castLimit);

            if (validTmdb.length > 0) {
                return validTmdb.map((p, idx) => ({
                    id: p.id ? `tmdb:${p.id}` : `cast:${idx}`,
                    kpPersonId: null,
                    tmdbPersonId: p.id ? Number(p.id) : null,
                    name: p.name || p.original_name || '',
                    originalName: p.originalName || p.original_name || null,
                    photoUrl: p.photoUrl || (p.profile_path ? `https://image.tmdb.org/t/p/w185${p.profile_path}` : (p.photo || null)),
                    role: 'ACTOR',
                    character: p.character || null,
                    job: 'Actor',
                    department: 'Acting',
                    order: typeof p.order === 'number' ? p.order : idx,
                    providerSource: 'TMDB'
                })).sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
            }
        }

        return [];
    }

    /**
     * Resolve crew credits with canonical preference and legacy fallback adapter.
     * @param {Object} movie 
     * @returns {Array<Object>}
     */
    getMovieCrew(movie) {
        if (!movie || typeof movie !== 'object') return [];

        // 1. Canonical credits.crew
        if (Array.isArray(movie.credits?.crew) && movie.credits.crew.length > 0) {
            return movie.credits.crew.slice(0, 30);
        }

        // 2. Legacy movie.persons fallback
        if (Array.isArray(movie.persons) && movie.persons.length > 0) {
            const canonicalTaxonomyMap = {
                'DIRECTOR': 'DIRECTOR',
                'WRITER': 'WRITER',
                'PRODUCER': 'PRODUCER',
                'COMPOSER': 'COMPOSER',
                'OPERATOR': 'CINEMATOGRAPHY',
                'EDITOR': 'EDITOR',
                'DESIGNER': 'DESIGNER'
            };

            const legacyCrew = movie.persons
                .filter(p => p && (p.enProfession || '').toUpperCase() !== 'ACTOR')
                .filter(p => p.name || p.enName)
                .slice(0, 30);

            if (legacyCrew.length > 0) {
                return legacyCrew.map((p, idx) => {
                    const prof = (p.enProfession || '').toUpperCase();
                    const canonicalRole = canonicalTaxonomyMap[prof] || 'OTHER';
                    return {
                        id: p.id ? `kp:${p.id}` : `crew:${idx}`,
                        kpPersonId: p.id ? Number(p.id) : null,
                        tmdbPersonId: null,
                        name: (p.name || p.enName || '').trim(),
                        originalName: p.enName ? String(p.enName).trim() : null,
                        photoUrl: p.photo || null,
                        role: canonicalRole,
                        character: null,
                        job: p.profession || prof,
                        department: canonicalRole,
                        order: null,
                        providerSource: 'KP'
                    };
                });
            }
        }

        // 3. Legacy movie.tmdbCredits fallback
        if (Array.isArray(movie.tmdbCredits?.crew) && movie.tmdbCredits.crew.length > 0) {
            const mapTmdbRole = (member) => {
                const job = (member.job || '').toLowerCase();
                const dept = (member.department || '').toLowerCase();
                if (job === 'director' || dept === 'directing') return 'DIRECTOR';
                if (job.includes('writer') || job.includes('screenplay') || job.includes('story') || dept === 'writing') return 'WRITER';
                if (job.includes('producer') || job.includes('executive producer') || dept === 'production') return 'PRODUCER';
                if (job.includes('composer') || job.includes('original music') || job.includes('music') || dept === 'sound') return 'COMPOSER';
                if (job.includes('cinematograph') || job.includes('photography') || dept === 'camera') return 'CINEMATOGRAPHY';
                if (job.includes('editor') || dept === 'editing') return 'EDITOR';
                if (job.includes('production design') || job.includes('art direction') || dept === 'art') return 'DESIGNER';
                return 'OTHER';
            };

            const validTmdbCrew = movie.tmdbCredits.crew
                .filter(p => p && (p.name || p.original_name || p.originalName))
                .slice(0, 30);

            if (validTmdbCrew.length > 0) {
                return validTmdbCrew.map((p, idx) => ({
                    id: p.id ? `tmdb:${p.id}` : `crew:${idx}`,
                    kpPersonId: null,
                    tmdbPersonId: p.id ? Number(p.id) : null,
                    name: p.name || p.original_name || '',
                    originalName: p.originalName || p.original_name || null,
                    photoUrl: p.photoUrl || (p.profile_path ? `https://image.tmdb.org/t/p/w185${p.profile_path}` : (p.photo || null)),
                    role: mapTmdbRole(p),
                    character: null,
                    job: p.job || 'Crew',
                    department: p.department || 'Crew',
                    order: null,
                    providerSource: 'TMDB'
                }));
            }
        }

        return [];
    }

    /**
     * Format crew names for a specific canonical role with deduplication and bounded count.
     * @param {Array<Object>} crew 
     * @param {string} role 
     * @param {number} maxCount 
     * @returns {string}
     */
    formatCrewCategory(crew, role, maxCount = 5) {
        if (!Array.isArray(crew) || crew.length === 0) return '';
        const members = crew.filter(c => c && c.role === role && c.name && typeof c.name === 'string' && c.name.trim().length > 0);
        if (members.length === 0) return '';

        const seenKeys = new Set();
        const uniqueMembers = [];

        for (const m of members) {
            const key = m.id || (m.kpPersonId ? `kp:${m.kpPersonId}` : (m.tmdbPersonId ? `tmdb:${m.tmdbPersonId}` : m.name.trim().toLowerCase()));
            if (!seenKeys.has(key)) {
                seenKeys.add(key);
                uniqueMembers.push(m);
            }
        }

        if (uniqueMembers.length === 0) return '';
        const visible = uniqueMembers.slice(0, maxCount);
        const remaining = uniqueMembers.length - visible.length;

        const renderedItems = visible.map(m => {
            const personKey = (typeof m.id === 'string' && /^(tmdb|kp):\d+$/i.test(m.id.trim()))
                ? m.id.trim()
                : (m.kpPersonId && Number(m.kpPersonId) > 0 ? `kp:${m.kpPersonId}` : (m.tmdbPersonId && Number(m.tmdbPersonId) > 0 ? `tmdb:${m.tmdbPersonId}` : null));
            
            const escapedName = this.escapeHtml(m.name.trim());
            if (personKey) {
                return `<a href="../person-details/person-details.html?personKey=${encodeURIComponent(personKey)}" class="crew-link">${escapedName}</a>`;
            }
            return escapedName;
        });

        return renderedItems.join(', ') + (remaining > 0 ? ` +${remaining}` : '');
    }

    /**
     * Render single actor card markup.
     * @param {Object} actor 
     * @returns {string}
     */
    /**
     * TMDB's notes after a character, «(voice)», «(uncredited)» and «(archive footage)»,
     * in the interface language, with the person page's words.
     * @param {string} text
     * @returns {string}
     */
    localizeCreditNotes(text) {
        if (!text) return '';
        return text.replace(/\((voice|uncredited|archive footage)\)/gi, (match, note) => {
            const key = `person_details.credit_notes.${note.toLowerCase().replace(' ', '_')}`;
            const label = i18n.get(key);
            return label && label !== key ? `(${label})` : match;
        });
    }

    renderActorCard(actor, options = null) {
        if (!actor) return '';
        const photoUrl = actor.photoUrl || actor.photo || '';
        const isEnglish = i18n.currentLocale === 'en';
        const name = (isEnglish && actor.originalName)
            ? actor.originalName
            : (actor.name || actor.originalName || actor.enName || i18n.get('movie_details.actors_tab.unknown'));
        // Kinopoisk's Cyrillic character where it has one, outside the English interface;
        // TMDB's notes such as «(voice)» in the interface language.
        const character = this.localizeCreditNotes(((!isEnglish && actor.characterLocal) || actor.character || actor.description || '').trim());
        // A series lists how many episodes each actor played in: the main cast and a
        // one-episode guest read differently.
        const episodes = Number(actor.episodeCount);
        let episodesLabel = '';
        if (Number.isInteger(episodes) && episodes > 0) {
            let plural = 'many';
            try {
                plural = new Intl.PluralRules(isEnglish ? 'en' : 'ru').select(episodes);
            } catch { /* The plural form only picks a word. */ }
            const unit = { one: 'episodes_one', few: 'episodes_few' }[plural] || 'episodes_many';
            episodesLabel = `${episodes} ${i18n.get(`movie_details.actors_tab.${unit}`)}`;
        }

        const personKey = (typeof actor.id === 'string' && /^(tmdb|kp):\d+$/i.test(actor.id.trim()))
            ? actor.id.trim()
            : (actor.kpPersonId && Number(actor.kpPersonId) > 0 ? `kp:${actor.kpPersonId}` : (actor.tmdbPersonId && Number(actor.tmdbPersonId) > 0 ? `tmdb:${actor.tmdbPersonId}` : null));

        const isClickable = Boolean(personKey);
        const cardTag = isClickable ? 'a' : 'div';
        const remainingClass = options?.remaining ? ' actor-card--remaining' : '';
        const hiddenAttr = options?.hidden ? ' hidden' : '';
        // Hybrid casts are keyed by TMDB id but usually carry the matched KP person id.
        const kpPersonId = Number(actor.kpPersonId) > 0
            ? Number(actor.kpPersonId)
            : Number(/^kp:(\d+)$/i.exec(personKey || '')?.[1]) || null;
        const kpAttr = kpPersonId ? ` data-kp-person-id="${kpPersonId}"` : '';
        const linkAttrs = isClickable
            ? `href="../person-details/person-details.html?personKey=${encodeURIComponent(personKey)}" class="actor-card actor-card--link${remainingClass}" aria-label="${this.escapeHtml(name)}"${hiddenAttr}${kpAttr}`
            : `class="actor-card${remainingClass}"${hiddenAttr}${kpAttr}`;

        return `
            <${cardTag} ${linkAttrs}>
                <div class="actor-photo-container">
                    ${photoUrl ? `
                    <img src="${this.escapeHtml(photoUrl)}" alt="${this.escapeHtml(name)}" class="actor-photo" loading="lazy" decoding="async">
                    ` : `
                    <div class="actor-placeholder">
                        <svg data-icon="USER" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 2A4 4 0 1 0 10 10A4 4 0 1 0 10 2Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 12C13.6 12 16 13.8 16.6 16.2C16.7 16.7 16.4 17 15.9 17H4.1C3.6 17 3.3 16.7 3.4 16.2C4 13.8 6.4 12 10 12Z"/></svg>
                    </div>
                    `}
                </div>
                <div class="actor-info">
                    <div class="actor-name">${this.escapeHtml(name)}</div>
                    ${character ? `<div class="actor-character" title="${this.escapeHtml(character)}">${this.escapeHtml(character)}</div>` : ''}
                    ${episodesLabel ? `<div class="actor-episodes">${this.escapeHtml(episodesLabel)}</div>` : ''}
                </div>
            </${cardTag}>
        `;
    }

    /**
     * Show each actor's age at the film's release. Runs when the Actors tab is
     * opened, not on page load, and only for the cards on screen: the collapsed
     * grid shows three rows, and the rest are read when it expands. Each run costs
     * at most one batched Kinopoisk request for people whose birth date is not
     * cached yet (see ActorAgeService), even for a cast of 150.
     * @param {Object} movie
     */
    async hydrateActorAges(movie) {
        if (typeof ActorAgeService === 'undefined') return;
        const grid = document.getElementById('actorsGrid');
        if (!grid) return;
        const key = String(movie?.kinopoiskId || movie?.id || '');
        // The grid counted its columns while its tab was hidden; count them again now
        // that it shows, so the cards on screen are the ones asked for.
        const toggle = grid.closest('.actors-tab-wrapper')?.querySelector('[data-action="toggle-actors"]');
        this.applyActorsGridVisibility(grid, toggle?.getAttribute('aria-expanded') === 'true');
        const cards = Array.from(grid.querySelectorAll('.actor-card[data-kp-person-id]'))
            .filter(card => !card.hidden && card.dataset.ageFor !== key);
        if (cards.length === 0) return;
        cards.forEach(card => { card.dataset.ageFor = key; });

        const releaseDate = typeof movie?.premiere?.world === 'string' ? movie.premiere.world : null;
        const release = { date: releaseDate, year: movie?.year || null };
        if (!releaseDate && !release.year) return;

        try {
            this.actorAgeService ||= new ActorAgeService({
                kinopoiskService: window.kinopoiskService || (typeof KinopoiskService !== 'undefined' ? new KinopoiskService() : null)
            });
            const birthDates = await this.actorAgeService.getBirthDates(cards.map(card => card.dataset.kpPersonId));
            if (!grid.isConnected) return;
            const units = [i18n.get('movie_details.actors_tab.age_one'), i18n.get('movie_details.actors_tab.age_few'), i18n.get('movie_details.actors_tab.age_many')];
            const title = i18n.get('movie_details.actors_tab.age_title');
            for (const card of cards) {
                const age = ActorAgeService.computeAgeAtRelease(birthDates.get(Number(card.dataset.kpPersonId)), release);
                const info = card.querySelector('.actor-info');
                if (age === null || !info || info.querySelector('.actor-age')) continue;
                const label = document.createElement('div');
                label.className = 'actor-age';
                label.title = title;
                label.textContent = `${age} ${Utils.selectRussianPlural(age, units)}`;
                info.appendChild(label);
            }
        } catch (error) {
            // Ages are decoration: let the next tab open retry.
            cards.forEach(card => { delete card.dataset.ageFor; });
            console.warn('Actor ages unavailable:', error?.message);
        }
    }

    /**
     * Render entire actors tab content with 16-card initial view and expandable remaining cards.
     * @param {Array<Object>} cast 
     * @returns {string}
     */
    renderActorsTab(cast) {
        if (!Array.isArray(cast) || cast.length === 0) {
            return `<div class="no-data-placeholder"><p>${i18n.get('movie_details.actors_tab.no_data')}</p></div>`;
        }

        const boundedCast = cast.slice(0, 150);

        return `
            <div class="actors-tab-wrapper">
                <div class="actors-grid" id="actorsGrid">
                    ${boundedCast.map(actor => this.renderActorCard(actor)).join('')}
                </div>
                <div class="actors-expand-container">
                    <button type="button" class="btn-show-more-actors" data-action="toggle-actors" aria-expanded="false" aria-controls="actorsGrid">
                        Показать ещё
                    </button>
                </div>
            </div>
        `;
    }

    /**
     * Read the number of columns produced by the CSS grid.
     * CSS remains the responsive layout authority; this only adapts visibility.
     * @param {HTMLElement} grid
     * @returns {number}
     */
    getActorsGridColumnCount(grid) {
        if (!grid || typeof getComputedStyle !== 'function') return 1;
        const template = getComputedStyle(grid).gridTemplateColumns || '';
        const columnCount = template.split(/\s+/).filter(Boolean).length;
        return Math.max(1, columnCount);
    }

    /**
     * Apply three complete rows while collapsed, or reveal every card when expanded.
     * @param {HTMLElement} grid
     * @param {boolean} expanded
     */
    applyActorsGridVisibility(grid, expanded = false) {
        if (!grid) return;

        const cards = Array.from(grid.querySelectorAll(':scope > .actor-card'));
        const columnCount = this.getActorsGridColumnCount(grid);
        const initialVisibleCount = Math.min(cards.length, columnCount * 3);
        const hiddenCount = expanded ? 0 : Math.max(0, cards.length - initialVisibleCount);

        grid.dataset.initialVisibleCount = String(initialVisibleCount);
        grid.dataset.expanded = String(expanded);
        cards.forEach((card, index) => {
            card.hidden = !expanded && index >= initialVisibleCount;
        });

        const wrapper = grid.closest('.actors-tab-wrapper');
        const button = wrapper?.querySelector('[data-action="toggle-actors"]');
        const expandContainer = button?.closest('.actors-expand-container');
        if (button) {
            button.setAttribute('aria-expanded', String(expanded));
            button.removeAttribute('data-remaining-count');
            button.textContent = expanded ? 'Скрыть' : `Показать ещё ${hiddenCount}`;
        }
        if (expandContainer) {
            expandContainer.hidden = hiddenCount === 0;
        }
    }

    disconnectActorsGridObserver() {
        if (this.actorsGridResizeObserver) {
            this.actorsGridResizeObserver.disconnect();
            this.actorsGridResizeObserver = null;
        }
    }

    setupActorsGridVisibility() {
        this.disconnectActorsGridObserver();
        const grid = document.getElementById('actorsGrid');
        if (!grid) return;

        const button = grid.closest('.actors-tab-wrapper')?.querySelector('[data-action="toggle-actors"]');
        const applyCurrentState = () => {
            if (!grid.isConnected) return;
            const expanded = button?.getAttribute('aria-expanded') === 'true';
            this.applyActorsGridVisibility(grid, expanded);
        };

        applyCurrentState();

        if (typeof ResizeObserver === 'function') {
            this.actorsGridResizeObserver = new ResizeObserver(() => {
                if (button?.getAttribute('aria-expanded') !== 'true') {
                    applyCurrentState();
                }
            });
            this.actorsGridResizeObserver.observe(grid);
        }
    }

    renderAwardsTab(awards) {
        if (!awards || awards.length === 0 || typeof AwardsList === 'undefined') {
            return `<div class="no-data-placeholder"><p>${i18n.get('movie_details.awards_tab.no_data')}</p></div>`;
        }
        return AwardsList.render(awards, { mode: 'film', i18n, idPrefix: 'movieAwards' });
    }

    createMovieFramesSection(movie) {
        const frameSource = Array.isArray(movie.frames) ? movie.frames :
            (Array.isArray(movie.images) ? movie.images : []);
        // TMDB contributes one backdrop URL, while this UI expects a frame array.
        // Treat it as a single frame instead of calling Array.prototype.map on a string.
        let frames = frameSource.length > 0 ? frameSource :
            (typeof movie.backdrop === 'string' && movie.backdrop ? [{ url: movie.backdrop, type: 'backdrop' }] : []);
        if (!frames.length && movie.posterUrl) {
            frames = [{ url: movie.posterUrl, type: 'poster' }];
        }
        if (!frames.length) return '';

        const displayFrames = frames.slice(0, 6);
        movie.displayFrames = displayFrames;

        const framesHTML = displayFrames.map((frame, index) => {
            const frameUrl = typeof frame === 'string' ? frame : (frame.url || frame.previewUrl || '');
            if (!frameUrl) return '';
            return `<div class="movie-frame" data-frame-url="${this.escapeHtml(frameUrl)}" data-frame-index="${index}"><img src="${this.escapeHtml(frameUrl)}" alt="Кадр" class="movie-frame-image" loading="lazy" decoding="async" data-fallback="frame"></div>`;
        }).join('');

        return framesHTML ? `<div class="movie-frames-section"><h4>${i18n.get('movie_details.frames')}</h4><div class="movie-frames-grid">${framesHTML}</div></div>` : '';
    }

    translateVideoType(type) {
        if (!type || typeof type !== 'string') return 'Видео';
        const map = {
            'trailer': 'Трейлер',
            'teaser': 'Тизер',
            'clip': 'Клип',
            'featurette': 'Фрагмент',
            'behind the scenes': 'О съемках',
            'bloopers': 'Неудачные дубли'
        };
        return map[type.trim().toLowerCase()] || type;
    }

    /**
     * Pure sorting and ranking function for videos.
     * Tier 1: Official Trailer
     * Tier 2: Official Teaser
     * Tier 3: Non-official Trailer
     * Tier 4: Non-official Teaser
     * Tier 5: Other videos
     * Inside tiers: Preferred language (ru) -> English (en) -> recency.
     * @param {Array<Object>} videos 
     * @param {string} preferredLanguage 
     * @returns {Array<Object>}
     */
    rankVideos(videos, preferredLanguage = 'ru') {
        if (!Array.isArray(videos) || videos.length === 0) return [];
        const prefLang = (preferredLanguage || 'ru').toLowerCase();
        
        const getVideoScore = (v) => {
            if (!v) return -1;
            const type = (v.type || '').toLowerCase().trim();
            const isOfficial = Boolean(v.official);
            const lang = (v.language || v.iso_639_1 || '').toLowerCase().trim();
            
            let typeScore = 10;
            if (type === 'trailer') {
                typeScore = isOfficial ? 1000 : 600;
            } else if (type === 'teaser') {
                typeScore = isOfficial ? 800 : 400;
            } else if (type === 'clip') {
                typeScore = 200;
            } else if (type === 'featurette') {
                typeScore = 100;
            } else if (type === 'behind the scenes') {
                typeScore = 50;
            }
            
            let langScore = 0;
            if (lang === prefLang) {
                langScore = 50;
            } else if (lang === 'en') {
                langScore = 10;
            }
            
            return typeScore + langScore;
        };
        
        return [...videos]
            .filter(v => v && ((v.provider || v.site || '').toLowerCase() === 'youtube' ? Boolean(v.key && String(v.key).trim()) : Boolean(v.videoUrl)))
            .sort((a, b) => {
                const scoreDiff = getVideoScore(b) - getVideoScore(a);
                if (scoreDiff !== 0) return scoreDiff;
                const dateA = a.publishedAt || a.published_at ? new Date(a.publishedAt || a.published_at).getTime() : 0;
                const dateB = b.publishedAt || b.published_at ? new Date(b.publishedAt || b.published_at).getTime() : 0;
                return dateB - dateA;
            });
    }

    /**
     * Deterministic pure selector for primary trailer.
     * @param {Array<Object>} videos 
     * @param {string} preferredLanguage 
     * @returns {Object|null}
     */
    selectPrimaryTrailer(videos, preferredLanguage = 'ru') {
        if (!Array.isArray(videos) || videos.length === 0) return null;
        const ranked = this.rankVideos(videos, preferredLanguage);
        if (ranked.length === 0) return null;
        
        // Find best trailer or teaser first
        const candidate = ranked.find(v => {
            const type = (v.type || '').toLowerCase().trim();
            return type === 'trailer' || type === 'teaser';
        }) || ranked[0];
        
        if (!candidate) return null;
        
        return {
            provider: candidate.provider || candidate.site || 'YouTube',
            key: candidate.key ? String(candidate.key).trim() : null,
            name: String(candidate.name || candidate.title || 'Трейлер').trim(),
            type: String(candidate.type || 'Trailer').trim(),
            official: Boolean(candidate.official),
            language: candidate.language || candidate.iso_639_1 || null,
            posterUrl: candidate.posterUrl || null,
            duration: candidate.duration || '',
            videoUrl: candidate.videoUrl || null
        };
    }

    /**
     * Resolve primary trailer and its source synchronously from movie DTO following source hierarchy:
     * 1. TMDB Structured Videos (movie.videos) -> 'TMDB_STRUCTURED'
     * 2. KP / Legacy Structured Trailers (movie.trailers / movie.trailer) -> 'KP_STRUCTURED'
     * Returns { trailer: Object, source: string } or null if scraper fallback is needed.
     * @param {Object} movie 
     * @param {string} [preferredLanguage='ru']
     * @returns {{ trailer: Object, source: string }|null}
     */
    resolvePrimaryTrailer(movie, preferredLanguage = 'ru') {
        if (!movie) return null;
        
        // 1. TMDB Structured Videos Priority
        if (Array.isArray(movie.videos) && movie.videos.length > 0) {
            const primaryTrailer = this.selectPrimaryTrailer(movie.videos, preferredLanguage);
            if (primaryTrailer) {
                return { trailer: primaryTrailer, source: 'TMDB_STRUCTURED' };
            }
        }
        
        // 2. KP / Legacy Structured Trailers Priority
        if (Array.isArray(movie.trailers) && movie.trailers.length > 0) {
            const kpTrailer = this.selectPrimaryTrailer(movie.trailers, preferredLanguage);
            if (kpTrailer) {
                return { trailer: kpTrailer, source: 'KP_STRUCTURED' };
            }
        } else if (movie.trailer && (movie.trailer.videoUrl || movie.trailer.key)) {
            return { trailer: movie.trailer, source: 'KP_STRUCTURED' };
        }
        
        return null;
    }

    /**
     * Resolve and render primary trailer following source hierarchy:
     * 1. TMDB Structured Videos (movie.videos)
     * 2. KP / Legacy Structured Trailers (movie.trailers / movie.trailer)
     * 3. Scraper Fallback (TrailerParsingService)
     * @param {Object} movie 
     */
    resolveAndRenderTrailer(movie) {
        if (!movie) return;
        const pageContext = this.capturePageContext(movie);
        const isSeries = Boolean(movie.isSeries || (movie.type && ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(movie.type)));
        
        const primaryTrailerResult = this.resolvePrimaryTrailer(movie);
        if (primaryTrailerResult) {
            console.log(`[MovieDetails] Trailer source: ${primaryTrailerResult.source}`);
            this.renderTrailerBlock(primaryTrailerResult.trailer, primaryTrailerResult.source);
            return;
        }
        
        // 3. Scraper Fallback
        this.loadTrailerFallback(movie.kinopoiskId, isSeries, pageContext);
    }

    renderVideosSection(videos, excludeKey = null) {
        if (!Array.isArray(videos) || videos.length === 0) return '';
        const rankedVideos = this.rankVideos(videos);
        const youtubeVideos = rankedVideos.filter(v => v && (v.provider || v.site || '').toLowerCase() === 'youtube' && v.key && String(v.key).trim().length > 0);
        if (youtubeVideos.length === 0) return '';
        
        // Deduplicate by key and filter out excludeKey if provided
        const seenKeys = new Set();
        const uniqueVideos = [];
        const normalizedExclude = excludeKey ? String(excludeKey).trim() : null;

        for (const v of youtubeVideos) {
            const key = String(v.key).trim();
            if (normalizedExclude && key === normalizedExclude) continue;
            if (!seenKeys.has(key)) {
                seenKeys.add(key);
                uniqueVideos.push(v);
            }
        }

        const displayVideos = uniqueVideos.slice(0, 6);
        if (displayVideos.length === 0) return '';

        return `
            <div class="movie-videos-section">
                <h4>Трейлеры и видео</h4>
                <div class="movie-videos-grid">
                    ${displayVideos.map(video => `
                        <div class="movie-video-card" data-video-key="${this.escapeHtml(video.key)}" data-video-name="${this.escapeHtml(video.name || 'Видео')}">
                            <div class="movie-video-thumb-container">
                                <img src="https://i.ytimg.com/vi/${encodeURIComponent(video.key)}/hqdefault.jpg" 
                                     alt="${this.escapeHtml(video.name || 'Видео')}" 
                                     class="movie-video-thumb" 
                                     loading="lazy" 
                                     decoding="async" 
                                     data-fallback="youtube-thumb" 
                                     data-key="${encodeURIComponent(video.key)}">
                                <div class="movie-video-play-badge" aria-hidden="true">
                                    <svg data-icon="PLAY" aria-hidden="true" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3.9C5 2.9 5.9 2.3 6.7 2.9L16.2 8.9C17 9.5 17 10.5 16.2 11.1L6.7 17.1C5.9 17.7 5 17.1 5 16.1Z"/></svg>
                                </div>
                                <div class="movie-video-badges">
                                    ${video.official ? '<span class="movie-video-badge badge-official">Официальный</span>' : ''}
                                    <span class="movie-video-badge badge-type">${this.escapeHtml(this.translateVideoType(video.type))}</span>
                                </div>
                            </div>
                            <div class="movie-video-info">
                                <span class="movie-video-title" title="${this.escapeHtml(video.name || '')}">${this.escapeHtml(video.name || '')}</span>
                            </div>
                        </div>
                    `).join('')}
                </div>
            </div>
        `;
    }

    /**
     * Brings the Actors tab in line with the complete movie when the cached first
     * paint listed other actors. A record kept before every season's cast and
     * Kinopoisk's extra actors were read showed only the latest season until the
     * next visit, though the fresh cast was already saved.
     * @param {Object} movie
     */
    patchActorsTab(movie) {
        const pane = typeof document?.getElementById === 'function' ? document.getElementById('tab-actors') : null;
        if (!pane) return;
        const cast = this.getMovieCast(movie);
        const signature = MovieDetailsManager.castSignature(cast);
        if (cast.length === 0 || signature === this.renderedCastSignature) return;
        this.renderedCastSignature = signature;
        const expanded = pane.querySelector('[data-action="toggle-actors"]')?.getAttribute('aria-expanded') === 'true';
        pane.innerHTML = this.renderActorsTab(cast);
        const tabButton = document.getElementById('tab-btn-actors');
        if (tabButton) {
            tabButton.disabled = false;
            tabButton.classList.remove('disabled');
        }
        this.setupActorsGridVisibility();
        this.setupCharacterTranslation();
        const grid = document.getElementById('actorsGrid');
        if (expanded && grid) this.applyActorsGridVisibility(grid, true);
        if (pane.classList.contains('active')) void this.hydrateActorAges(movie);
    }

    /**
     * The Actors tab's character names in Russian by themselves in the Russian
     * interface: foreign characters keep their original spelling on TMDB and Kinopoisk,
     * and Chrome's on-device translator shows them in Russian (CharacterNameTranslator).
     */
    setupCharacterTranslation() {
        this.characterTranslation?.destroy();
        this.characterTranslation = null;
        const Translator = typeof window !== 'undefined' ? window.CharacterNameTranslator : null;
        if (typeof Translator?.shared !== 'function' || i18n.currentLocale !== 'ru') return;
        if (typeof document?.getElementById !== 'function' || !document.getElementById('actorsGrid')) return;
        this.characterTranslation = Translator.shared().autoTranslate({
            elements: () => document.querySelectorAll('#actorsGrid .actor-character'),
            originalLabel: name => i18n.get('character_names.original_title').replace('{name}', name)
        });
    }

    renderFactsTab(facts) {
        if (!Array.isArray(facts) || facts.length === 0) return '';
        const validFacts = facts.filter(f => f && typeof f.value === 'string' && f.value.trim().length > 0);
        if (validFacts.length === 0) return '';

        const hasMoreThan5 = validFacts.length > 5;
        const initialFacts = hasMoreThan5 ? validFacts.slice(0, 5) : validFacts;
        const hiddenFacts = hasMoreThan5 ? validFacts.slice(5) : [];

        const renderFactCard = (fact) => {
            const isSpoiler = Boolean(fact.spoiler);
            if (isSpoiler) {
                return `
                    <div class="fact-item fact-item--spoiler">
                        <div class="fact-spoiler-guard">
                            <button class="btn-reveal-spoiler" type="button">
                                <svg data-icon="WARNING" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 3.2L17.4 16H2.6Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 3.2L17.4 16H2.6ZM10 7H10A1 1 0 0 1 11 8V10.6A1 1 0 0 1 10 11.6H10A1 1 0 0 1 9 10.6V8A1 1 0 0 1 10 7ZM10 12.45A1.15 1.15 0 1 0 10 14.75A1.15 1.15 0 1 0 10 12.45Z"/></svg>
                                <span>Факт содержит спойлер (показать)</span>
                            </button>
                        </div>
                        <p class="fact-text fact-text--concealed">${this.escapeHtml(fact.value)}</p>
                    </div>
                `;
            }
            return `
                <div class="fact-item">
                    <p class="fact-text">${this.escapeHtml(fact.value)}</p>
                </div>
            `;
        };

        return `
            <div class="facts-list">${initialFacts.map(renderFactCard).join('')}</div>
            ${hasMoreThan5 ? `
                <div class="facts-list facts-list-hidden" style="display: none;">${hiddenFacts.map(renderFactCard).join('')}</div>
                <button class="btn-show-all-facts">Показать ещё ${hiddenFacts.length} ${this.getPluralFacts(hiddenFacts.length)}</button>
            ` : ''}
        `;
    }

    getPluralFacts(count) {
        return Utils.selectRussianPlural(count, ['факт', 'факта', 'фактов']);
    }

    /**
     * Opens the clicked movie frame in the shared ImageLightbox gallery.
     * @param {string} frameUrl - URL of the clicked frame (used only for safety check)
     * @param {number} frameIndex - Index in displayFrames to start from
     */
    showFrameModal(frameUrl, frameIndex) {
        const movie = this.selectedMovie;
        if (!movie) return;

        const frames = movie.displayFrames || movie.frames || [];
        if (frames.length === 0) return;

        const urls = frames.map(f =>
            typeof f === 'string' ? f : (f.url || f.previewUrl || '')
        ).filter(Boolean);

        if (urls.length === 0) return;

        if (window.ImageLightbox) {
            window.ImageLightbox.show(urls, Math.max(0, frameIndex));
        }
    }

    bindMovieFrameInteractions() {
        const container = this.elements.movieDetailsContainer;
        if (!container || typeof container.querySelectorAll !== 'function') return;

        container.querySelectorAll('.movie-frame').forEach((frame) => {
            if (frame.dataset.frameInteractionBound === 'true') return;

            frame.dataset.frameInteractionBound = 'true';
            frame.setAttribute('role', 'button');
            frame.setAttribute('tabindex', '0');
            frame.setAttribute('aria-label', 'Открыть кадр фильма');

            const openFrame = () => {
                const url = frame.getAttribute('data-frame-url');
                const index = Number.parseInt(frame.getAttribute('data-frame-index') || '0', 10);
                if (url) this.showFrameModal(url, Number.isFinite(index) ? index : 0);
            };

            frame.addEventListener('click', (event) => {
                event.preventDefault();
                openFrame();
            });
            frame.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    openFrame();
                }
            });
        });
    }

    async loadTrailerFallback(movieId, isSeries = false, pageContext = this.capturePageContext()) {
        if (!this.trailerService || !movieId) return;
        
        try {
            console.log('[MovieDetails] Trailer source: SCRAPER (invoking fallback)');
            const trailerRequest = this.perf?.requestStart('TRAILER_FALLBACK', { purpose: 'trailer-fallback' });
            const trailer = await this.trailerService.getTrailer(movieId, isSeries);
            this.perf?.requestEnd(trailerRequest);
            if (!this.isPageContextCurrent(pageContext)) return;
            if (trailer && (trailer.videoUrl || trailer.key)) {
                console.log('[MovieDetails] Trailer source: SCRAPER');
                this.renderTrailerBlock(trailer, 'SCRAPER');
            } else {
                console.log('[MovieDetails] Trailer source: NONE');
            }
        } catch (error) {
            console.warn('[MovieDetails] Scraper trailer fallback failed (continuing gracefully):', error);
            console.log('[MovieDetails] Trailer source: NONE');
        }
    }

    renderTrailerBlock(trailer, source = 'TMDB_STRUCTURED') {
        if (!trailer) return;
        const actionContainer = this.elements.movieDetailsContainer?.querySelector('.movie-actions-container');
        if (!actionContainer) return;
        
        // Check if already exists
        if (this.elements.movieDetailsContainer?.querySelector('.trailer-block-container')) return;

        const container = document.createElement('div');
        container.className = 'trailer-block-container';
        
        // Resolve poster: trailer poster, high-res YouTube thumb, or movie poster
        let posterUrl = trailer.posterUrl;
        if (!posterUrl && trailer.key) {
            posterUrl = `https://i.ytimg.com/vi/${encodeURIComponent(trailer.key)}/hqdefault.jpg`;
        }
        if (!posterUrl) {
            posterUrl = this.selectedMovie?.posterUrl || '/src/shared/assets/icons/app/icon48.png';
        }

        const title = trailer.name || trailer.title || 'Трейлер';
        const duration = trailer.duration || '';
        const keyAttr = trailer.key ? `data-fallback="youtube-thumb" data-key="${encodeURIComponent(trailer.key)}"` : '';
        const videoKeyAttr = trailer.key ? `data-video-key="${this.escapeHtml(trailer.key)}"` : '';
        const videoUrlAttr = trailer.videoUrl ? `data-video-url="${this.escapeHtml(trailer.videoUrl)}"` : '';
        const providerAttr = trailer.provider ? `data-video-provider="${this.escapeHtml(trailer.provider)}"` : '';

        container.innerHTML = `
            <div class="trailer-block" role="button" tabindex="0" data-source="${this.escapeHtml(source)}" ${videoKeyAttr} ${videoUrlAttr} ${providerAttr} data-video-name="${this.escapeHtml(title)}">
                <div class="trailer-poster-wrapper">
                    <img src="${this.escapeHtml(posterUrl)}" alt="${this.escapeHtml(title)}" class="trailer-poster" loading="lazy" decoding="async" ${keyAttr}>
                    <div class="trailer-play-icon" aria-hidden="true">
                        <svg data-icon="PLAY" aria-hidden="true" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3.9C5 2.9 5.9 2.3 6.7 2.9L16.2 8.9C17 9.5 17 10.5 16.2 11.1L6.7 17.1C5.9 17.7 5 17.1 5 16.1Z"/></svg>
                    </div>
                    ${duration ? `<span class="trailer-duration">${this.escapeHtml(duration)}</span>` : ''}
                </div>
                <div class="trailer-info">
                    <span class="trailer-title">${this.escapeHtml(title)}</span>
                </div>
            </div>
        `;
        
        // Insert AFTER the action container (Rate/Watch buttons)
        actionContainer.parentNode.insertBefore(container, actionContainer.nextSibling);
        const snapshot = this.getRenderEnrichmentSnapshot();
        if (snapshot) snapshot.trailer = { trailer, source };
    }

    openVideoModal(video, trigger = document.activeElement) {
        if (!video) return;
        this.youtubeTitleRequestToken = null;
        const modal = this.elements.trailerModal;
        const container = this.elements.trailerContainer;
        const titleEl = this.elements.trailerTitle;
        
        if (!modal || !container) {
            console.error('[MovieDetails] Trailer modal elements missing');
            return;
        }
        
        const title = video.name || video.title || 'Видео';
        if (titleEl) titleEl.textContent = title;
        
        let embedUrl = '';
        const isYouTube = (video.provider || '').toLowerCase() === 'youtube' || Boolean(video.key);
        const parsedYouTubeUrl = video.videoUrl
            && typeof Utils !== 'undefined'
            && typeof Utils.extractYouTubeVideoInfo === 'function'
            ? Utils.extractYouTubeVideoInfo(video.videoUrl)
            : null;
        
        if ((isYouTube && video.key) || parsedYouTubeUrl) {
            const key = video.key || parsedYouTubeUrl.id;
            const start = Number.isSafeInteger(video.start) && video.start > 0
                ? video.start
                : (parsedYouTubeUrl?.startSeconds || 0);
            // Our movie player over YouTube, not YouTube's own chrome.
            embedUrl = typeof PlayerConfig !== 'undefined' && PlayerConfig.buildYouTubePlayerUrl
                ? PlayerConfig.buildYouTubePlayerUrl(key, { start })
                : `https://www.youtube-nocookie.com/embed/${encodeURIComponent(key)}?autoplay=1${start > 0 ? `&start=${start}` : ''}&rel=0`;
        } else if (video.videoUrl) {
            // If videoUrl is a YouTube URL, extract key for safe embed
            const ytMatch = video.videoUrl.match(/(?:youtube\.com\/(?:[^/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?/\s]+)/i);
            if (ytMatch && ytMatch[1]) {
                embedUrl = typeof PlayerConfig !== 'undefined' && PlayerConfig.buildYouTubePlayerUrl
                    ? PlayerConfig.buildYouTubePlayerUrl(ytMatch[1])
                    : `https://www.youtube-nocookie.com/embed/${encodeURIComponent(ytMatch[1])}?autoplay=1&rel=0`;
            } else {
                embedUrl = video.videoUrl;
            }
        }
        
        if (!embedUrl) {
            console.error('[MovieDetails] No video URL or key available for playback:', video);
            if (typeof Utils !== 'undefined') Utils.showToast('Ссылка на видео не найдена', 'error');
            return;
        }
        
        if (!this.renderFrameInto(container, embedUrl, {
            allow: 'autoplay; encrypted-media; picture-in-picture',
            title: title || 'Video player'
        })) {
            console.error('[MovieDetails] Rejected trailer URL with an unsupported scheme');
            if (typeof Utils !== 'undefined') Utils.showToast('Ссылка на видео не найдена', 'error');
            return;
        }
        
        this.openAccessibleDialog(modal, trigger);
    }

    /**
     * Resolve a YouTube title for a comment link without delaying video playback.
     * @param {string} videoUrl - Original YouTube URL from the comment
     * @param {string} videoId - Validated YouTube video ID
     * @returns {Promise<void>}
     */
    async loadYouTubeCommentTitle(videoUrl, videoId) {
        if (!videoUrl || !videoId) return;

        const requestToken = Symbol('youtube-title-request');
        this.youtubeTitleRequestToken = requestToken;
        this.youtubeTitleCache ||= new Map();

        const titleEl = this.elements?.trailerTitle;
        const fallbackTitle = () => {
            if (this.youtubeTitleRequestToken !== requestToken || !titleEl) return;
            titleEl.textContent = 'Видео';
            titleEl.removeAttribute?.('title');
            titleEl.setAttribute?.('aria-busy', 'false');
        };
        const renderTitle = (fullTitle) => {
            if (this.youtubeTitleRequestToken !== requestToken || !titleEl) return;

            const maxTitleLength = 96;
            const displayTitle = fullTitle.length > maxTitleLength
                ? `${fullTitle.slice(0, maxTitleLength - 1).trimEnd()}…`
                : fullTitle;

            titleEl.textContent = displayTitle;
            titleEl.setAttribute?.('aria-busy', 'false');
            if (displayTitle !== fullTitle) {
                titleEl.setAttribute?.('title', fullTitle);
            } else {
                titleEl.removeAttribute?.('title');
            }
        };

        titleEl?.setAttribute?.('aria-busy', 'true');

        const cachedTitle = this.youtubeTitleCache.get(videoId);
        if (cachedTitle) {
            renderTitle(cachedTitle);
            return;
        }

        try {
            const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(videoUrl)}&format=json`;
            const response = await fetch(endpoint);
            if (!response || !response.ok) {
                fallbackTitle();
                return;
            }

            const payload = await response.json();
            const title = typeof payload?.title === 'string' ? payload.title.trim() : '';
            if (!title) {
                fallbackTitle();
                return;
            }

            if (this.youtubeTitleCache.size >= 100) {
                this.youtubeTitleCache.delete(this.youtubeTitleCache.keys().next().value);
            }
            this.youtubeTitleCache.set(videoId, title);
            renderTitle(title);
        } catch {
            // The video remains playable with the generic fallback title.
            fallbackTitle();
        }
    }

    closeTrailerModal() {
        this.youtubeTitleRequestToken = null;
        if (this.elements.trailerModal) {
            this.closeAccessibleDialog(this.elements.trailerModal);
        }
        if (this.elements.trailerContainer) {
            if (typeof this.elements.trailerContainer.querySelector === 'function') {
                const iframe = this.elements.trailerContainer.querySelector('iframe');
                if (iframe && iframe.contentWindow) {
                    try {
                        this.postToPlayerFrame(iframe, { action: 'DESTROY' });
                    } catch {
                        // Ignore cross-origin destroy error on unmount
                    }
                }
            }
            this.elements.trailerContainer.innerHTML = ''; // Stop playback
        }
    }
}

function installMovieDetailsCreditsAndVideos(targetClass) {
    MovieDetailsManager = targetClass;
    const source = MovieDetailsCreditsAndVideosMethods.prototype;
    Object.getOwnPropertyNames(source).forEach(name => {
        if (name === 'constructor') return;
        if (Object.prototype.hasOwnProperty.call(targetClass.prototype, name)) {
            throw new Error(`MovieDetails already defines ${name}`);
        }
        Object.defineProperty(targetClass.prototype, name, Object.getOwnPropertyDescriptor(source, name));
    });
    return targetClass;
}

global.MovieDetailsCreditsAndVideosMethods = MovieDetailsCreditsAndVideosMethods;
global.installMovieDetailsCreditsAndVideos = installMovieDetailsCreditsAndVideos;
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { MovieDetailsCreditsAndVideosMethods, installMovieDetailsCreditsAndVideos };
}
})(globalThis);
