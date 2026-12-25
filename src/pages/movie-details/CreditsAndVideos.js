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

const MEDIA_PLAY_ICON = '<svg data-icon="PLAY" aria-hidden="true" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3.9C5 2.9 5.9 2.3 6.7 2.9L16.2 8.9C17 9.5 17 10.5 16.2 11.1L6.7 17.1C5.9 17.7 5 17.1 5 16.1Z"/></svg>';
/** Tiles of the «Видео и кадры» mosaic. */
const MEDIA_MOSAIC_TILES = 5;
/** Tiles of the «Видео» and «Кадры» tabs: three rows of four. */
const MEDIA_GRID_TILES = 12;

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

        container.querySelectorAll('iframe').forEach(existing => {
            try { existing.src = 'about:blank'; } catch { /* ignore */ }
        });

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
        placeholder.textContent = i18n.get(`movie_details.soundtrack.${state.status === 'missing' ? 'missing' : 'unavailable'}`);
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

    formatCrewCategory(crew, role, maxCount = 5) {
        return this.formatPeople((Array.isArray(crew) ? crew : []).filter(person => person?.role === role), maxCount);
    }

    /**
     * Names that open their people's pages, each once. The ones past `maxCount` are counted: «и ещё 18»,
     * a button when `restAction` says what it opens.
     * @param {Array<Object>} people
     * @param {number} maxCount
     * @param {string} [restAction]
     * @returns {string}
     */
    formatPeople(people, maxCount, restAction = '') {
        const unique = new Map();
        for (const person of people) {
            const name = typeof person?.name === 'string' ? person.name.trim() : '';
            if (!name) continue;
            const personKey = /^(tmdb|kp):\d+$/i.test(String(person.id || '').trim()) ? person.id.trim()
                : Number(person.kpPersonId) > 0 ? `kp:${person.kpPersonId}`
                    : Number(person.tmdbPersonId) > 0 ? `tmdb:${person.tmdbPersonId}` : null;
            const key = personKey || person.id || name.toLowerCase();
            if (!unique.has(key)) unique.set(key, { name: this.escapeHtml(name), personKey });
        }
        const shown = [...unique.values()].slice(0, maxCount).map(({ name, personKey }) => personKey
            ? `<a href="../person-details/person-details.html?personKey=${encodeURIComponent(personKey)}" class="crew-link">${name}</a>`
            : name).join(', ');
        const rest = unique.size - maxCount;
        if (rest <= 0) return shown;
        return `${shown} ${restAction ? `<button type="button" class="crew-link" data-action="${restAction}">${this.restLabel(rest)}</button>` : this.restLabel(rest)}`;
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
                    <button type="button" class="btn btn-show-more-actors" data-action="toggle-actors" aria-expanded="false" aria-controls="actorsGrid"></button>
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
        const restCount = cards.length - initialVisibleCount;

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
            button.textContent = expanded
                ? i18n.get('movie_details.actors_tab.show_less')
                : i18n.get('movie_details.actors_tab.show_more').replace('{count}', String(restCount));
        }
        if (expandContainer) {
            expandContainer.hidden = restCount === 0;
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

    /**
     * «Видео и кадры»: one mosaic with the main trailer large, two more videos and the first stills;
     * «Видео» and «Кадры» show everything of one kind. Without one of them there are no tabs.
     * Styles: media-block.css.
     * @param {Object} movie
     * @param {string|null} [excludeKey] - a video already shown elsewhere, left out
     * @returns {string} the section, or '' when there is neither a video nor a still
     */
    renderMediaSection(movie, excludeKey = null) {
        if (!movie || typeof movie !== 'object') return '';
        const primary = this.getMediaPrimaryTrailer(movie);
        const others = this.getMediaVideos(movie, primary, excludeKey);
        const videos = primary ? [primary, ...others] : others;
        const frames = this.getMovieFrames(movie);
        // The lightbox walks every still, not only the tiles on screen. The list belongs to
        // the section last rendered, not to the movie object: the object a later patch
        // renders from can differ from selectedMovie, whose old list then opened the
        // wrong picture (often the TMDB backdrop with its poster art).
        movie.displayFrames = frames;
        this.mediaFrameUrls = frames.map(frame => frame.url);
        if (!videos.length && !frames.length) return '';

        const withTabs = videos.length > 0 && frames.length > 0;
        const tabs = withTabs ? [
            { id: 'all', label: this.mediaText('tab_all', 'Всё'), content: this.renderMediaMosaic(videos, frames) },
            { id: 'videos', label: this.mediaText('tab_videos', 'Видео'), count: videos.length, content: this.renderMediaVideos(videos) },
            { id: 'frames', label: this.mediaText('tab_frames', 'Кадры'), count: frames.length, content: this.renderMediaFrames(frames) }
        ] : [{ id: 'all', content: videos.length > MEDIA_MOSAIC_TILES ? this.renderMediaVideos(videos) : this.renderMediaMosaic(videos, frames) }];
        const remembered = this.mediaActiveTab && String(this.mediaActiveTab.movieId) === String(movie.kinopoiskId ?? '')
            ? this.mediaActiveTab.tab
            : null;
        const active = tabs.some(tab => tab.id === remembered) ? remembered : 'all';
        const title = this.mediaText('title', 'Видео и кадры');

        const tablist = withTabs ? `
                    <div class="segmented md-media-tabs" role="tablist" aria-label="${this.escapeHtml(title)}">
                        ${tabs.map(tab => `<button type="button" class="md-media-tab" role="tab" id="movieMediaTab-${tab.id}" data-media-tab="${tab.id}" aria-controls="movieMediaPanel-${tab.id}" aria-selected="${tab.id === active}" tabindex="${tab.id === active ? 0 : -1}">${this.escapeHtml(tab.label)}${tab.count ? ` <span class="md-media-tab-count">${tab.count}</span>` : ''}</button>`).join('')}
                    </div>` : '';
        const panel = ({ id, content }) => {
            const roleAttrs = withTabs
                ? ` role="tabpanel" aria-labelledby="movieMediaTab-${id}"${id === active ? '' : ' hidden'}`
                : '';
            return `<div class="md-media-panel md-media-panel--${id}" id="movieMediaPanel-${id}"${roleAttrs}>${content}</div>`;
        };

        return `
            <section class="md-media-section md-rail-section" id="movieMediaSection" aria-labelledby="movieMediaTitle" data-media-key="${this.escapeHtml(this.getMediaSignature(primary, others, frames))}">
                <div class="md-media-header">
                    <h2 class="md-section-title" id="movieMediaTitle">${this.escapeHtml(title)}</h2>${tablist}
                </div>
                <div class="md-media-stack">
                    ${tabs.map(panel).join('')}
                </div>
            </section>`;
    }

    /** Text under movie_details.media.*, with {name} parameters; the Russian text when the key is missing. */
    mediaText(key, fallback, params = null) {
        const fullKey = `movie_details.media.${key}`;
        const value = typeof i18n !== 'undefined' && typeof i18n?.get === 'function' ? i18n.get(fullKey) : '';
        let text = typeof value === 'string' && value && value !== fullKey ? value : fallback;
        if (params) {
            Object.entries(params).forEach(([name, replacement]) => {
                text = text.split(`{${name}}`).join(String(replacement));
            });
        }
        return text;
    }

    /**
     * Stills with a URL, originals in `url` and the tile size in `previewUrl`. TMDB's one
     * backdrop counts as a still; the poster never does.
     * @param {Object} movie
     * @returns {Array<{url: string, previewUrl: string}>}
     */
    getMovieFrames(movie) {
        // Kinopoisk's stills first, then TMDB's backdrops without lettering (`stills`).
        const kinopoisk = [movie?.frames, movie?.images].find(list => Array.isArray(list) && list.length > 0) || [];
        const tmdb = Array.isArray(movie?.stills) ? movie.stills : [];
        const listed = [...kinopoisk, ...tmdb];
        const source = listed.length > 0 ? listed
            : (typeof movie?.backdrop === 'string' && movie.backdrop ? [{ url: movie.backdrop, type: 'backdrop' }] : []);
        const seen = new Set();
        return source.map(frame => {
            const original = typeof frame === 'string' ? frame : (frame?.url || frame?.previewUrl || '');
            if (!original || seen.has(original)) return null;
            seen.add(original);
            const preview = (typeof frame === 'object' && frame.previewUrl) || this.getFramePreviewUrl(original);
            return typeof frame === 'object'
                ? { ...frame, url: original, previewUrl: preview }
                : { url: original, previewUrl: preview };
        }).filter(Boolean);
    }

    /** The structured main trailer, or the parser's one that renderTrailerBlock received for this film. */
    getMediaPrimaryTrailer(movie) {
        const structured = this.resolvePrimaryTrailer(movie)?.trailer;
        if (structured && this.getMediaVideoId(structured)) return structured;
        const late = this.mediaLateTrailer;
        return late && String(late.movieId) === String(movie?.kinopoiskId ?? '') && this.getMediaVideoId(late.trailer)
            ? late.trailer
            : null;
    }

    /** Every other playable video, best first, without repeats, the main trailer or excludeKey. */
    getMediaVideos(movie, primary = null, excludeKey = null) {
        // TMDB's videos (every language) and Kinopoisk's trailers together.
        const pool = [movie?.videos, movie?.trailers].filter(Array.isArray).flat();
        const seen = new Set([this.getMediaVideoId(primary), excludeKey ? String(excludeKey).trim() : ''].filter(Boolean));
        return this.rankVideos(pool).filter(video => {
            const id = this.getMediaVideoId(video);
            if (!id || seen.has(id)) return false;
            seen.add(id);
            return true;
        });
    }

    getMediaVideoId(video) {
        return video ? String(video.key || video.videoUrl || '').trim() : '';
    }

    /** What the section shows, so a late trailer or the same stills again leave it alone. */
    getMediaSignature(primary, videos, frames) {
        const text = [
            typeof i18n !== 'undefined' ? i18n.currentLocale : '',
            this.getMediaVideoId(primary),
            ...videos.map(video => this.getMediaVideoId(video)),
            ...frames.map(frame => frame.url)
        ].join('\n');
        let hash = 5381;
        for (let index = 0; index < text.length; index += 1) {
            hash = ((hash * 33) ^ text.charCodeAt(index)) >>> 0;
        }
        return `${frames.length}-${videos.length}-${hash.toString(36)}`;
    }

    /**
     * Thumbnails to try in order: the trailer's own poster, then YouTube's sizes.
     * @param {Object} video
     * @param {'feature'|'list'} size
     * @returns {string[]}
     */
    getMediaVideoThumbs(video, size = 'list') {
        const urls = [];
        if (typeof video?.posterUrl === 'string') urls.push(video.posterUrl);
        const isYouTube = (video?.provider || video?.site || '').toLowerCase() === 'youtube';
        const parsed = video?.videoUrl && typeof Utils !== 'undefined' && typeof Utils.extractYouTubeVideoInfo === 'function'
            ? Utils.extractYouTubeVideoInfo(video.videoUrl)
            : null;
        const key = (video?.key && (isYouTube || !video.videoUrl)) ? String(video.key).trim() : (parsed?.id || '');
        if (key) {
            const base = `https://i.ytimg.com/vi/${encodeURIComponent(key)}/`;
            const files = size === 'feature' ? ['maxresdefault.jpg', 'hqdefault.jpg'] : ['mqdefault.jpg', 'hqdefault.jpg'];
            files.forEach(file => urls.push(base + file));
        }
        return [...new Set(urls.filter(url => /^https?:\/\//i.test(url)))];
    }

    /** «Трейлер · Официальный · 2:58»: type, official mark and duration, whichever are known. */
    getMediaVideoMeta(video) {
        const parts = [this.translateVideoType(video?.type)];
        if (video?.official) parts.push(this.mediaText('official', 'Официальный'));
        if (video?.duration) parts.push(String(video.duration).trim());
        return parts.filter(Boolean).join(' · ');
    }

    renderMediaThumbImage(urls) {
        if (!urls.length) return '';
        const [first, ...rest] = urls;
        const fallbacks = rest.length ? ` data-media-fallbacks="${this.escapeHtml(rest.join(' '))}"` : '';
        return `<img src="${this.escapeHtml(first)}" alt="" class="md-media-img md-rail-img" loading="lazy" decoding="async"${fallbacks}>`;
    }

    renderMediaVideoAttrs(video, name) {
        const attrs = [
            'data-media-video',
            video.key ? `data-video-key="${this.escapeHtml(String(video.key).trim())}"` : '',
            video.videoUrl ? `data-video-url="${this.escapeHtml(video.videoUrl)}"` : '',
            (video.provider || video.site) ? `data-video-provider="${this.escapeHtml(video.provider || video.site)}"` : '',
            `data-video-name="${this.escapeHtml(name)}"`,
            `aria-label="${this.escapeHtml(this.mediaText('play', 'Смотреть: {title}', { title: name }))}"`
        ];
        return attrs.filter(Boolean).join(' ');
    }

    /** The first tile is twice as large; the last still says how many more there are. */
    renderMediaMosaic(videos, frames) {
        const shownVideos = videos.slice(0, Math.max(3, MEDIA_MOSAIC_TILES - frames.length));
        const shownFrames = frames.slice(0, MEDIA_MOSAIC_TILES - shownVideos.length);
        const count = shownVideos.length + shownFrames.length;
        return `<div class="md-media-tiles md-media-tiles--mosaic" data-count="${count}">${
            shownVideos.map((video, index) => this.renderMediaVideoTile(video, { isLarge: index === 0 || count === 2, meta: count < 3 })).join('')}${
            this.renderMediaFrameTiles(shownFrames, frames.length)}</div>`;
    }

    renderMediaVideos(videos) {
        const isLarge = videos.length < 4;
        const tiles = videos.map((video, index) => this.renderMediaVideoTile(video, { isLarge, meta: true, hidden: index >= MEDIA_GRID_TILES }));
        const more = videos.length > MEDIA_GRID_TILES
            ? `<button type="button" class="btn btn-ghost md-media-show-all" data-media-show-all>${this.escapeHtml(this.mediaText('show_all_videos', 'Показать все видео'))}</button>` : '';
        return `<div class="md-media-tiles" style="--cols: ${this.mediaColumns(videos.length)}" data-count="${videos.length}">${tiles.join('')}</div>${more}`;
    }

    renderMediaFrames(frames) {
        const shown = frames.slice(0, MEDIA_GRID_TILES);
        return `<div class="md-media-tiles" style="--cols: ${this.mediaColumns(shown.length)}" data-count="${shown.length}">${this.renderMediaFrameTiles(shown, frames.length)}</div>`;
    }

    /** Four in a row, or fewer when four would leave a row almost empty. */
    mediaColumns(count) {
        return [5, 6, 9].includes(count) ? 3 : Math.min(4, Math.max(2, count));
    }

    renderMediaVideoTile(video, { isLarge = false, meta = false, hidden = false } = {}) {
        const name = String(video.name || video.title || '').trim() || this.mediaText('video', 'Видео');
        const about = meta ? this.getMediaVideoMeta(video) : '';
        return `<button type="button" class="md-media-video" ${this.renderMediaVideoAttrs(video, name)}${hidden ? ' hidden' : ''}><span class="md-media-thumb">${this.renderMediaThumbImage(this.getMediaVideoThumbs(video, isLarge ? 'feature' : 'list'))}</span><span class="md-media-caption"><span class="md-media-play" aria-hidden="true">${MEDIA_PLAY_ICON}</span><span class="md-media-caption-text"><span class="md-media-video-title">${this.escapeHtml(name)}</span>${about ? `<span class="md-media-video-meta">${this.escapeHtml(about)}</span>` : ''}</span></span></button>`;
    }

    renderMediaFrameTiles(shown, total) {
        const rest = total - shown.length;
        return shown.map((frame, index) => {
            const isLast = rest > 0 && index === shown.length - 1;
            const label = isLast
                ? this.mediaText('all_frames_label', 'Все кадры, {count}', { count: total })
                : this.mediaText('open_frame', 'Открыть кадр {n}', { n: index + 1 });
            const more = isLast
                ? `<span class="md-media-more" aria-hidden="true"><span class="md-media-more-count">+${rest}</span><span class="md-media-more-label">${this.escapeHtml(i18n.plural('movie_details.media.more_frames', rest))}</span></span>`
                : '';
            return `<button type="button" class="md-media-frame" data-frame-url="${this.escapeHtml(frame.url)}" data-frame-index="${index}" aria-label="${this.escapeHtml(label)}"><span class="md-media-thumb">${this.renderMediaThumbImage([...new Set([frame.previewUrl, frame.url].filter(Boolean))])}</span>${more}</button>`;
        }).join('');
    }

    /**
     * Stills arrived after the first render (updateFramesSection on the page calls this):
     * patch the section, or put it in front of the reviews when there was none.
     * @param {Object} movie
     */
    updateMediaFrames(movie) {
        if (!movie) return;
        this.mountMediaSection(movie);
    }

    /** Replaces #movieMediaSection when what it shows changed, or inserts it before #userRatingsSection. */
    mountMediaSection(movie) {
        const container = this.elements?.movieDetailsContainer;
        if (!container || typeof container.querySelector !== 'function') return;
        const html = this.renderMediaSection(movie);
        if (!html) return;
        const doc = container.ownerDocument || document;
        const holder = doc.createElement('div');
        holder.innerHTML = html.trim();
        const next = holder.firstElementChild;
        if (!next) return;

        const existing = container.querySelector('#movieMediaSection');
        if (existing) {
            if (existing.dataset.mediaKey === next.dataset.mediaKey) return;
            const focusedId = existing.contains(doc.activeElement) ? doc.activeElement.id : '';
            existing.replaceWith(next);
            if (focusedId) doc.getElementById(focusedId)?.focus();
        } else {
            const description = container.querySelector('.movie-detail-description');
            if (!description) return;
            const reviews = description.querySelector('#userRatingsSection');
            if (reviews) description.insertBefore(next, reviews);
            else description.appendChild(next);
        }
        this.bindMovieFrameInteractions();
        this.scheduleRailNavSync?.();
    }

    /** Shows one tab of the section and remembers it for this film's later re-renders. */
    selectMediaTab(section, tabId, focus = false) {
        const tabs = Array.from(section?.querySelectorAll('[role="tab"][data-media-tab]') || []);
        const target = tabs.find(tab => tab.dataset.mediaTab === tabId);
        if (!target) return;
        tabs.forEach(tab => {
            const selected = tab === target;
            tab.setAttribute('aria-selected', String(selected));
            tab.tabIndex = selected ? 0 : -1;
            const panel = section.querySelector(`#${tab.getAttribute('aria-controls')}`);
            if (panel) panel.hidden = !selected;
        });
        this.mediaActiveTab = { movieId: this.selectedMovie?.kinopoiskId ?? null, tab: tabId };
        if (focus) target.focus();
    }

    /**
     * A thumbnail that failed (or YouTube's 120px «no such size» picture) moves to the next
     * size; with none left the image goes and the neutral surface stays, stills with the
     * film icon on it.
     */
    handleMediaImageFailure(img) {
        const fallbacks = (img.getAttribute('data-media-fallbacks') || '').split(' ').filter(Boolean);
        if (fallbacks.length) {
            const [next, ...rest] = fallbacks;
            if (rest.length) img.setAttribute('data-media-fallbacks', rest.join(' '));
            else img.removeAttribute('data-media-fallbacks');
            img.src = next;
            return;
        }
        const thumb = img.closest('.md-media-thumb');
        const isFrame = Boolean(img.closest('.md-media-frame'));
        img.remove();
        if (thumb && isFrame && typeof this.renderRailPosterPlaceholder === 'function') {
            thumb.insertAdjacentHTML('beforeend', this.renderRailPosterPlaceholder());
        }
    }

    bindMediaSection(section) {
        if (!section || section.dataset.mediaBound === 'true') return;
        section.dataset.mediaBound = 'true';

        section.addEventListener('click', (event) => {
            const tab = event.target.closest('[role="tab"][data-media-tab]');
            if (tab && section.contains(tab)) {
                this.selectMediaTab(section, tab.dataset.mediaTab);
                return;
            }
            const showAll = event.target.closest('[data-media-show-all]');
            if (showAll) {
                const hidden = [...showAll.parentElement.querySelectorAll('.md-media-video[hidden]')];
                hidden.forEach(tile => { tile.hidden = false; });
                showAll.remove();
                hidden[0].focus({ preventScroll: true });
                return;
            }
            const videoButton = event.target.closest('[data-media-video]');
            if (videoButton && section.contains(videoButton)) {
                event.preventDefault();
                this.openVideoModal({
                    key: videoButton.getAttribute('data-video-key'),
                    videoUrl: videoButton.getAttribute('data-video-url'),
                    provider: videoButton.getAttribute('data-video-provider'),
                    name: videoButton.getAttribute('data-video-name')
                }, videoButton);
                return;
            }
            const frame = event.target.closest('.md-media-frame');
            if (frame && section.contains(frame)) {
                event.preventDefault();
                const index = Number.parseInt(frame.getAttribute('data-frame-index') || '0', 10);
                this.showFrameModal(frame.getAttribute('data-frame-url'), Number.isFinite(index) ? index : 0);
            }
        });

        section.addEventListener('keydown', (event) => {
            const tab = event.target.closest?.('[role="tab"][data-media-tab]');
            if (!tab) return;
            const tabs = Array.from(section.querySelectorAll('[role="tab"][data-media-tab]'));
            const index = tabs.indexOf(tab);
            const nextIndex = {
                ArrowRight: (index + 1) % tabs.length,
                ArrowLeft: (index - 1 + tabs.length) % tabs.length,
                Home: 0,
                End: tabs.length - 1
            }[event.key];
            if (nextIndex === undefined) return;
            event.preventDefault();
            this.selectMediaTab(section, tabs[nextIndex].dataset.mediaTab, true);
        });

        // Image errors do not bubble: listen in the capture phase.
        section.addEventListener('error', (event) => {
            if (event.target?.classList?.contains('md-media-img')) this.handleMediaImageFailure(event.target);
        }, true);
        // YouTube answers a size it lacks, or a removed video, with a 120px grey picture.
        const isYouTubeStub = img => /^https:\/\/i\.ytimg\.com\//.test(img.currentSrc || img.src)
            && img.naturalWidth > 0 && img.naturalWidth <= 120;
        section.addEventListener('load', (event) => {
            const img = event.target;
            if (img?.classList?.contains('md-media-img') && isYouTubeStub(img)) this.handleMediaImageFailure(img);
        }, true);
        // Pictures that settled before this ran (from the cache) get the same checks.
        section.querySelectorAll('img.md-media-img').forEach(img => {
            if (!img.complete || !img.currentSrc) return;
            if (img.naturalWidth === 0 || isYouTubeStub(img)) this.handleMediaImageFailure(img);
        });
    }

    /** A TMDB original backdrop is shown in a tile at w780; other URLs stay as they are. */
    getFramePreviewUrl(url) {
        return typeof url === 'string'
            ? url.replace(/^(https?:\/\/image\.tmdb\.org\/t\/p\/)original\//, '$1w780/')
            : '';
    }

    translateVideoType(type) {
        if (!type || typeof type !== 'string') return this.mediaText('video', 'Видео');
        const map = {
            'trailer': ['trailer', 'Трейлер'],
            'teaser': ['teaser', 'Тизер'],
            'clip': ['clip', 'Клип'],
            'featurette': ['featurette', 'Фрагмент'],
            'behind the scenes': ['behind_the_scenes', 'О съёмках'],
            'bloopers': ['bloopers', 'Неудачные дубли']
        };
        const known = map[type.trim().toLowerCase()];
        return known ? this.mediaText(`type.${known[0]}`, known[1]) : type;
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
            name: String(candidate.name || candidate.title || this.mediaText('type.trailer', 'Трейлер')).trim(),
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
                                <span>${this.escapeHtml(i18n.get('movie_details.facts_tab.spoiler'))}</span>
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
                <button type="button" class="btn btn-show-all-facts">${this.escapeHtml(i18n.plural('movie_details.facts_tab.more', hiddenFacts.length))}</button>
            ` : ''}
        `;
    }

    /**
     * Opens a still in the shared ImageLightbox, which walks every still of the film.
     * @param {string} frameUrl - URL of the clicked still (only checked to be present)
     * @param {number} frameIndex - its index in displayFrames
     */
    showFrameModal(frameUrl, frameIndex) {
        const movie = this.selectedMovie;
        if (!movie || !frameUrl) return;

        // Originals of the section on screen, in tile order; the clicked tile is found by
        // its own URL, so a list built from another object can never open another still.
        const rendered = Array.isArray(this.mediaFrameUrls) && this.mediaFrameUrls.length > 0
            ? this.mediaFrameUrls
            : this.getMovieFrames(movie).map(frame => frame.url);
        let urls = rendered.filter(Boolean);
        let start = urls.indexOf(frameUrl);
        if (start === -1) {
            urls = [frameUrl, ...urls.filter(url => url !== frameUrl)];
            start = 0;
        }

        if (window.ImageLightbox) {
            window.ImageLightbox.show(urls, start);
        }
    }

    /** Wires the «Видео и кадры» section once: tabs, videos, stills and image fallbacks. */
    bindMovieFrameInteractions() {
        const container = this.elements?.movieDetailsContainer;
        if (!container || typeof container.querySelector !== 'function') return;
        this.bindMediaSection(container.querySelector('#movieMediaSection'));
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

    /**
     * The main trailer goes first in «Видео и кадры». A structured trailer is usually there
     * already; the parser's one arrives later and patches the section, or creates it.
     * @param {Object} trailer
     * @param {string} [source]
     */
    renderTrailerBlock(trailer, source = 'TMDB_STRUCTURED') {
        if (!trailer) return;
        const snapshot = this.getRenderEnrichmentSnapshot?.();
        if (snapshot) snapshot.trailer = { trailer, source };
        const movie = this.selectedMovie;
        if (!movie) return;
        this.mediaLateTrailer = { movieId: movie.kinopoiskId ?? null, trailer, source };
        this.mountMediaSection(movie);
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
        
        const title = video.name || video.title || this.mediaText('video', 'Видео');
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
            Utils.showToast(this.mediaText('no_link', 'У этого видео нет рабочей ссылки'), 'error');
            return;
        }
        
        if (!this.renderFrameInto(container, embedUrl, {
            allow: 'autoplay; encrypted-media; picture-in-picture',
            title: title || 'Video player'
        })) {
            console.error('[MovieDetails] Rejected trailer URL with an unsupported scheme');
            Utils.showToast(this.mediaText('no_link', 'У этого видео нет рабочей ссылки'), 'error');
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
            titleEl.textContent = this.mediaText('video', 'Видео');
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
