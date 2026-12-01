/**
 * Settings → «Новости»: what the News feed shows, «Только моё», keywords, spoilers, sources,
 * translation and view. Values are NewsFeedService's settings object (DEFAULT_NEWS_SETTINGS),
 * stored locally and mirrored to the profile by the service. Two hosts:
 * - Settings: a draft under the page's Save/Reset (settings.js asks isDirty(), calls save()
 *   and reset()).
 * - The «Новости» page's side panel (`autosave: true`): every change reaches the feed at once
 *   through onChange(settings) and is saved shortly after.
 * Either host passes changes made elsewhere (chrome.storage.onChanged) to applyExternal().
 */

const CATEGORIES = ['movie', 'tv', 'anime', 'other'];
const TYPES = ['trailer', 'casting', 'release_date', 'renewal', 'cancellation', 'box_office', 'review', 'festival', 'digest', 'rumor', 'other'];
const TYPE_ICON = {
    trailer: 'PLAY_BOX', casting: 'USERS', release_date: 'CALENDAR', renewal: 'REFRESH', cancellation: 'CLOSE',
    box_office: 'CHART_BARS', review: 'PEN', festival: 'LAUREL', digest: 'LIST', rumor: 'QUESTION', other: 'DOCUMENT'
};
const LISTS = ['plan_to_watch', 'watching', 'favorite', 'watched'];
const GROUPS = ['film_tv', 'anime', 'trailers'];
const LANGS = ['en', 'ru'];
const KINDS = ['editorial', 'blog', 'promo'];
const ORIGINS = ['foreign', 'ru_cis'];
const PREFER = ['ru', 'original', 'earliest'];

export class NewsSettingsPane {
    constructor({ root, i18n, onChange = () => {}, getUser = () => null, getDb = () => null, autosave = false, showHeader = true }) {
        this.root = root;
        this.i18n = i18n;
        this.onChange = onChange;
        this.autosave = autosave;
        this.showHeader = showHeader;
        this.saveTimer = 0;
        this.saving = null;
        this.externalCount = 0;
        this.getUser = getUser;
        this.getDb = getDb;
        this.Service = globalThis.NewsFeedService;
        this.initial = this.normalize(null);
        this.current = structuredClone(this.initial);
        this.sources = null;
        this.model = 'unknown';
        this.loaded = false;
        this.bound = false;
    }

    t(key, vars = {}) {
        return Object.entries(vars).reduce(
            (text, [name, value]) => text.replaceAll(`{${name}}`, value),
            this.i18n.get(`news.settings_pane.${key}`)
        );
    }

    news(key) {
        return this.i18n.get(`news.${key}`);
    }

    icon(name, size = 16) {
        const svg = (typeof Icons !== 'undefined' && Icons[name]) || '';
        return size === 20 ? svg : svg.replace('width="20" height="20"', `width="${size}" height="${size}"`);
    }

    esc(value) {
        return Utils.escapeHtml(String(value ?? ''));
    }

    normalize(raw) {
        return this.Service.normalizeNewsSettings(raw);
    }

    /** The interface language and the other one: the pair Chrome translates. */
    translationPair() {
        const to = this.i18n.currentLocale === 'ru' ? 'ru' : 'en';
        return { from: to === 'ru' ? 'en' : 'ru', to };
    }

    async load() {
        const uid = this.getUser()?.uid || null;
        const db = this.getDb();
        try {
            this.initial = this.normalize(await this.Service.loadSettings({ uid, db }));
        } catch {
            this.initial = this.normalize(null);
        }
        this.current = structuredClone(this.initial);
        this.loaded = true;
        this.render();
        this.root.removeAttribute('aria-busy');
        void this.loadSources(db, uid);
        void this.loadModelState();
    }

    async loadSources(db, uid) {
        if (!db || !uid) { this.sources = []; this.render(); return; }
        try {
            this.sources = await new this.Service({ db }).getSources();
        } catch {
            this.sources = [];
        }
        this.render();
    }

    async loadModelState() {
        if (typeof globalThis.Translator?.availability !== 'function') { this.model = 'unavailable'; this.render(); return; }
        try {
            const { from, to } = this.translationPair();
            this.modelPair = `${from}_${to}`;
            this.model = await Translator.availability({ sourceLanguage: from, targetLanguage: to });
        } catch {
            this.model = 'unavailable';
        }
        this.render();
    }

    isDirty() {
        if (!this.loaded) return false;
        const normalize = value => JSON.stringify(this.normalize(value));
        return normalize(this.current) !== normalize(this.initial);
    }

    async save() {
        clearTimeout(this.saveTimer);
        if (!this.isDirty()) return;
        const seen = this.externalCount;
        const saved = await this.Service.saveSettings(structuredClone(this.current), { uid: this.getUser()?.uid || null, db: this.getDb() });
        // Settings that arrived while the profile write was pending are newer than `saved`
        // (this save's own local write arrives that way too): keep them.
        const newer = this.externalCount !== seen;
        if (!newer) this.initial = this.normalize(saved);
        if (this.autosave) {
            // Changed again while saving: save the newer state too.
            if (this.isDirty()) this.scheduleSave();
            return;
        }
        if (!newer) this.current = structuredClone(this.initial);
        this.render();
    }

    /** Autosave: one write for a quick run of changes. */
    scheduleSave() {
        clearTimeout(this.saveTimer);
        this.saveTimer = setTimeout(() => {
            this.saving = this.save().catch(error => console.warn('[News] settings not saved', error)).finally(() => { this.saving = null; });
        }, 400);
    }

    /** Saves a pending autosave now (the panel closes or the page hides). */
    async flush() {
        if (this.saveTimer) await this.save().catch(() => {});
        await this.saving;
    }

    /**
     * Settings changed elsewhere (another tab, the other host, the feed's item menu). A draft
     * with unsaved changes in Settings stays as it is; otherwise the pane shows the new values.
     */
    applyExternal(raw) {
        if (!this.loaded) return;
        this.externalCount += 1;
        const next = this.normalize(raw);
        const same = JSON.stringify(next) === JSON.stringify(this.current);
        if (!this.autosave && this.isDirty()) {
            this.initial = next;
            this.onChange(this.current);
            return;
        }
        this.initial = next;
        if (same) return;
        this.current = structuredClone(next);
        this.render();
        if (!this.autosave) this.onChange(this.current);
    }

    async reset() {
        const defaults = this.normalize(null);
        const saved = await this.Service.saveSettings(defaults, { uid: this.getUser()?.uid || null, db: this.getDb() });
        this.initial = this.normalize(saved);
        this.current = structuredClone(this.initial);
        this.render();
    }

    change(mutate) {
        mutate(this.current);
        this.current = this.normalize(this.current);
        this.render();
        this.onChange(this.current);
        if (this.autosave) this.scheduleSave();
    }

    // ----- markup -----

    choice(group, key, on, label, iconName) {
        return `<button type="button" class="filter-choice" data-news-toggle="${group}" data-key="${key}" aria-pressed="${on}">${this.icon(on ? 'CHECK' : iconName)}${this.esc(label)}</button>`;
    }

    check(name, checked, label, count = '', { disabled = false, note = '' } = {}) {
        return `<label class="ns-check${note ? ' ns-check--note' : ''}"><input type="checkbox" data-news-check="${name}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''}><span class="ns-check__box">${this.icon('CHECK', 12)}</span><span class="ns-check__text">${this.esc(label)}${note ? `<span class="ns-check__note">${this.esc(note)}</span>` : ''}</span>${count ? `<small>${this.esc(count)}</small>` : ''}</label>`;
    }

    toggleRow(name, checked, title, text) {
        const id = `newsSetting-${name}`;
        return `<div class="setting-group-row">
            <div class="setting-info"><h4 class="setting-title" id="${id}">${this.esc(title)}</h4>${text ? `<p class="setting-desc">${this.esc(text)}</p>` : ''}</div>
            <label class="toggle-switch"><input type="checkbox" role="switch" data-news-check="${name}" aria-labelledby="${id}"${checked ? ' checked' : ''}><span class="toggle-slider"></span></label>
        </div>`;
    }

    segRow(name, value, title, text, options) {
        return `<div class="setting-group-row ns-seg-row">
            <div class="setting-info"><h4 class="setting-title">${this.esc(title)}</h4>${text ? `<p class="setting-desc">${this.esc(text)}</p>` : ''}</div>
            <div class="ns-seg" role="group" aria-label="${this.esc(title)}">${options.map(([key, label]) => `<button type="button" data-news-seg="${name}" data-value="${key}" aria-pressed="${value === key}">${this.esc(label)}</button>`).join('')}</div>
        </div>`;
    }

    keywords(kind, words) {
        const label = kind === 'show' ? this.t('keywords_show') : this.t('keywords_hide');
        return `<div class="ns-kw${kind === 'hide' ? ' ns-kw--hide' : ''}">
            <h4>${this.icon(kind === 'show' ? 'PLUS' : 'EYE_OFF')}${this.esc(label)}</h4>
            <p>${this.esc(kind === 'show' ? this.t('keywords_show_text') : this.t('keywords_hide_text'))}</p>
            <div class="ns-tokens">
                ${words.map(word => `<span class="ns-token">${this.esc(word)}<button type="button" data-news-word-remove="${kind}" data-word="${this.esc(word)}" aria-label="${this.esc(this.t('keywords_remove', { word }))}">${this.icon('CLOSE', 14)}</button></span>`).join('')}
                <input type="text" data-news-word-input="${kind}" maxlength="60" placeholder="${this.esc(this.t('keywords_placeholder'))}" aria-label="${this.esc(kind === 'show' ? this.t('keywords_add_show') : this.t('keywords_add_hide'))}">
            </div>
        </div>`;
    }

    sourceRow(source) {
        const on = this.current.sources[source.id] !== false;
        const letter = String(source.name || source.id).replace(/^the\s+/i, '').replace(/[^\p{L}\p{N}]/gu, '').charAt(0).toUpperCase() || '·';
        const id = `newsSource-${source.id}`;
        let status = source.perDay ? `<span class="ns-src__rate">${this.esc(this.t('per_day', { n: source.perDay }))}</span>` : '<span></span>';
        if (source.status === 'down') {
            const since = Number(source.lastSuccessAt) || 0;
            const text = since
                ? this.t('source_down_since', { time: new Intl.DateTimeFormat(this.i18n.currentLocale === 'ru' ? 'ru-RU' : 'en-US', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(since)) })
                : this.t('source_down');
            status = `<span class="ns-src__status ns-src__status--warn" title="${this.esc(source.lastError || '')}">${this.icon('WARNING', 14)}${this.esc(text)}</span>`;
        } else if (source.status === 'unknown') {
            status = `<span class="ns-src__status">${this.esc(this.t('source_unknown'))}</span>`;
        }
        const groupKey = `news.settings_pane.group_${source.group || 'other'}`;
        const group = this.i18n.get(groupKey);
        const meta = [source.domain, group && group !== groupKey ? group : this.t('group_other')].filter(Boolean).join(' · ');
        return `<div class="ns-src" data-off="${!on}">
            <span class="ns-src__mark" aria-hidden="true">${this.esc(letter)}</span>
            <span><span class="ns-src__name" id="${this.esc(id)}">${this.esc(source.name || source.id)}</span><span class="ns-src__meta">${this.esc(meta)}</span></span>
            ${status}
            <label class="toggle-switch"><input type="checkbox" role="switch" data-news-source="${this.esc(source.id)}" aria-labelledby="${this.esc(id)}"${on ? ' checked' : ''}><span class="toggle-slider"></span></label>
        </div>`;
    }

    sourcesBlock() {
        if (this.sources === null) return '<div class="app-loader app-loader--inline" role="status"><span class="app-loader__indicator" aria-hidden="true"></span></div>';
        if (!this.sources.length) return `<p class="ns-hint">${this.esc(this.t('sources_empty'))}</p>`;
        const order = source => {
            const index = GROUPS.indexOf(source.group);
            return index === -1 ? GROUPS.length : index;
        };
        return `<div class="ns-sources">${LANGS.map(lang => {
            const list = this.sources
                .filter(source => (LANGS.includes(source.lang) ? source.lang : 'en') === lang)
                .sort((a, b) => order(a) - order(b));
            if (!list.length) return '';
            const on = list.filter(source => this.current.sources[source.id] !== false).length;
            const id = `newsSourcesLang-${lang}`;
            const languageOff = !this.current.languages[lang];
            return `<div class="ns-lang-head" data-off="${languageOff}">
                    <span class="ns-lang-head__title" id="${id}">${this.esc(this.t(`sources_${lang}`))}</span>
                    <span class="ns-lang-head__meta">${this.esc(languageOff ? this.t('sources_lang_off') : this.t('sources_on', { on, total: list.length }))}</span>
                    <label class="toggle-switch" title="${this.esc(this.t('sources_group_toggle'))}"><input type="checkbox" role="switch" data-news-source-group="${lang}" aria-labelledby="${id}"${on === list.length ? ' checked' : ''}><span class="toggle-slider"></span></label>
                </div>`
                + list.map(source => this.sourceRow(source)).join('');
        }).join('')}</div>`;
    }

    render() {
        if (!this.root) return;
        const s = this.current;
        const focus = document.activeElement && this.root.contains(document.activeElement) ? this.focusKey(document.activeElement) : null;
        const pair = this.translationPair();
        if (this.modelPair && this.modelPair !== `${pair.from}_${pair.to}`) { this.modelPair = `${pair.from}_${pair.to}`; void this.loadModelState(); }
        const modelText = { available: 'model_available', downloadable: 'model_downloadable', downloading: 'model_downloading', unavailable: 'model_unavailable' }[this.model];
        this.root.innerHTML = `
            ${this.showHeader ? `<div class="pane-header">
                <h2>${this.esc(this.t('title'))}</h2>
                <p>${this.esc(this.t('description'))}</p>
            </div>` : `<p class="ns-hint ns-panel-note">${this.esc(this.t('panel_note'))}</p>`}

            <div class="settings-section">
                <h3 class="section-title">${this.icon('FILTER', 20)}${this.esc(this.t('what_title'))}</h3>
                <p class="section-description">${this.esc(this.t('what_text'))}</p>
                <div class="ns-sub">${this.esc(this.t('categories'))}</div>
                <div class="filter-choices" role="group" aria-label="${this.esc(this.t('categories'))}">
                    ${CATEGORIES.map(category => this.choice('categories', category, s.categories[category], this.news(`cat_${category}`), 'FILM')).join('')}
                </div>
                <div class="ns-sub">${this.esc(this.t('types'))}</div>
                <div class="filter-choices" role="group" aria-label="${this.esc(this.t('types'))}">
                    ${TYPES.map(type => this.choice('types', type, s.types[type], this.news(`type_${type}`), TYPE_ICON[type])).join('')}
                </div>
                <p class="ns-hint">${this.esc(this.t('types_hint'))}</p>
                <div class="ns-sub">${this.esc(this.t('kinds_title'))}</div>
                <div class="ns-checks" role="group" aria-label="${this.esc(this.t('kinds_title'))}">
                    ${KINDS.map(kind => this.check(`kind:${kind}`, s.kinds[kind], this.t(`kind_${kind}`), '', { note: this.t(`kind_${kind}_text`) })).join('')}
                </div>
                <div class="ns-sub">${this.esc(this.t('origin_title'))}</div>
                <div class="ns-checks" role="group" aria-label="${this.esc(this.t('origin_title'))}">
                    ${ORIGINS.map(origin => this.check(`origin:${origin}`, s.origin[origin], this.t(`origin_${origin}`))).join('')}
                </div>
                <p class="ns-hint">${this.esc(this.t('origin_hint'))}</p>
            </div>

            <div class="settings-section">
                <h3 class="section-title">${this.icon('WORDS', 20)}${this.esc(this.t('languages_title'))}</h3>
                <p class="section-description">${this.esc(this.t('languages_text'))}</p>
                <div class="ns-checks" role="group" aria-label="${this.esc(this.t('languages_title'))}">
                    ${LANGS.map(lang => this.check(`lang:${lang}`, s.languages[lang], this.t(`lang_${lang}`), '', { disabled: s.languages[lang] && LANGS.filter(other => s.languages[other]).length === 1 })).join('')}
                </div>
                ${LANGS.every(lang => s.languages[lang]) ? `<div class="ns-stack" style="margin-top: 16px;">${this.segRow('preferLang', s.preferLang, this.t('prefer_title'), this.t('prefer_text'), PREFER.map(key => [key, this.t(`prefer_${key}`)]))}</div>` : ''}
            </div>

            <div class="settings-section">
                <h3 class="section-title">${this.icon('BOOKMARK', 20)}${this.esc(this.t('mine_title'))}</h3>
                <p class="section-description">${this.esc(this.t('mine_text'))}</p>
                <div class="ns-stack">${this.toggleRow('openWithMineOnly', s.mine.openWithMineOnly, this.t('mine_default'), this.t('mine_default_text'))}</div>
                <div class="ns-sub">${this.esc(this.t('mine_lists'))}</div>
                <div class="ns-checks" role="group" aria-label="${this.esc(this.t('mine_lists'))}">
                    ${LISTS.map(list => this.check(`list:${list}`, s.mine.lists[list], this.news(`list_${list}`))).join('')}
                    ${this.check('followedPeople', s.mine.followedPeople, this.t('mine_people'))}
                    ${this.check('highRated', s.mine.highRated, this.t('mine_high', { n: s.mine.highRatedMin }))}
                </div>
            </div>

            <div class="settings-section">
                <h3 class="section-title">${this.icon('SEARCH', 20)}${this.esc(this.t('keywords_title'))}</h3>
                <p class="section-description">${this.esc(this.t('keywords_text'))}</p>
                <div class="ns-keywords">${this.keywords('show', s.keywords.show)}${this.keywords('hide', s.keywords.hide)}</div>
                <p class="ns-hint">${this.esc(this.t('keywords_hint'))}</p>
            </div>

            <div class="settings-section">
                <h3 class="section-title">${this.icon('EYE_OFF', 20)}${this.esc(this.t('spoilers_title'))}</h3>
                <p class="section-description">${this.esc(this.t('spoilers_text'))}</p>
                <div class="ns-stack">
                    ${this.toggleRow('spoilersHide', s.spoilers.hide, this.t('spoilers_hide'), this.t('spoilers_hide_text'))}
                    ${s.spoilers.hide ? this.segRow('spoilerScope', s.spoilers.scope, this.t('spoilers_scope'), '', [['watching', this.t('scope_watching')], ['mine', this.t('scope_mine')], ['all', this.t('scope_all')]]) : ''}
                </div>
            </div>

            <div class="settings-section">
                <h3 class="section-title">${this.icon('LINK', 20)}${this.esc(this.t('sources_title'))}</h3>
                <p class="section-description">${this.esc(this.t('sources_text'))}</p>
                ${this.sourcesBlock()}
                <div class="ns-add" aria-disabled="true">
                    <h4>${this.esc(this.t('custom_title'))}</h4>
                    <p>${this.esc(this.t('custom_text'))}</p>
                </div>
            </div>

            <div class="settings-section">
                <h3 class="section-title">${this.icon('GLOBE', 20)}${this.esc(this.t('translation_title'))}</h3>
                <p class="section-description">${this.esc(this.t('translation_text'))}</p>
                <div class="mode-options ns-modes-3" role="radiogroup" aria-label="${this.esc(this.t('translation_title'))}">
                    ${[['original', 'tr_original'], ['button', 'tr_button'], ['auto_titles', 'tr_auto']].map(([mode, key]) => `<label class="mode-card"><input type="radio" name="newsTranslation" value="${mode}" data-news-radio="translation"${s.translation.mode === mode ? ' checked' : ''}><div class="mode-content"><div class="mode-info"><h4>${this.esc(this.t(key))}</h4><p>${this.esc(this.t(`${key}_text`))}</p></div></div></label>`).join('')}
                </div>
                ${s.translation.mode !== 'original' ? `<div class="ns-checks">${this.check('summaries', s.translation.summaries, this.t('tr_summaries'))}</div>` : ''}
                ${modelText ? `<div class="ns-model" role="status">${this.icon(this.model === 'available' ? 'CHECK' : this.model === 'unavailable' ? 'WARNING' : 'DOWNLOADS', 20)}<span>${this.esc(this.t(modelText, { pair: this.t(`pair_${pair.from}_${pair.to}`) }))}</span></div>` : ''}
            </div>

            <div class="settings-section">
                <h3 class="section-title">${this.icon('GRID', 20)}${this.esc(this.t('view_title'))}</h3>
                <p class="section-description">${this.esc(this.t('view_text'))}</p>
                <div class="mode-options ns-modes-3" role="radiogroup" aria-label="${this.esc(this.t('view_title'))}">
                    <label class="mode-card"><input type="radio" name="newsDensity" value="images" data-news-radio="density"${s.view.density === 'images' ? ' checked' : ''}><div class="mode-content"><div class="ns-mini ns-mini--rows" aria-hidden="true"><b><i></i><s></s></b><b><i></i><s></s></b></div><div class="mode-info"><h4>${this.esc(this.t('view_images'))}</h4><p>${this.esc(this.t('view_images_text'))}</p></div></div></label>
                    <label class="mode-card"><input type="radio" name="newsDensity" value="compact" data-news-radio="density"${s.view.density === 'compact' ? ' checked' : ''}><div class="mode-content"><div class="ns-mini ns-mini--list" aria-hidden="true"><i></i><i></i><i></i><i></i></div><div class="mode-info"><h4>${this.esc(this.t('view_compact'))}</h4><p>${this.esc(this.t('view_compact_text'))}</p></div></div></label>
                </div>
                <div class="ns-stack" style="margin-top: 16px;">
                    ${this.segRow('expandFirst', s.view.expandFirst, this.t('expand_first'), '', [['media', this.t('expand_media')], ['text', this.t('expand_text')]])}
                    ${this.segRow('readOn', s.view.readOn, this.t('read_on'), '', [['open', this.t('read_open')], ['scroll', this.t('read_scroll')]])}
                    ${this.toggleRow('showNavCount', s.view.showNavCount, this.t('nav_count'), this.t('nav_count_text'))}
                    ${this.toggleRow('topCollapsed', s.topCollapsed, this.t('top_collapsed'), '')}
                </div>
            </div>`;
        if (focus) this.root.querySelector(focus)?.focus();
        this.bind();
    }

    /** A selector that finds the same control after a repaint. */
    focusKey(element) {
        for (const name of ['data-news-toggle', 'data-news-check', 'data-news-seg', 'data-news-source', 'data-news-source-group', 'data-news-word-input', 'data-news-radio']) {
            if (!element.hasAttribute(name)) continue;
            const value = CSS.escape(element.getAttribute(name));
            if (name === 'data-news-toggle') return `[data-news-toggle="${value}"][data-key="${CSS.escape(element.dataset.key)}"]`;
            if (name === 'data-news-seg' || name === 'data-news-radio') return `[${name}="${value}"][${name === 'data-news-seg' ? 'data-value' : 'value'}="${CSS.escape(element.dataset.value || element.value)}"]`;
            return `[${name}="${value}"]`;
        }
        return null;
    }

    bind() {
        if (this.bound) return;
        this.bound = true;
        this.root.addEventListener('click', event => {
            const toggle = event.target.closest('[data-news-toggle]');
            if (toggle) {
                const { newsToggle: group, key } = toggle.dataset;
                this.change(settings => { settings[group][key] = !settings[group][key]; });
                return;
            }
            const seg = event.target.closest('[data-news-seg]');
            if (seg) {
                const value = seg.dataset.value;
                this.change(settings => {
                    if (seg.dataset.newsSeg === 'spoilerScope') settings.spoilers.scope = value;
                    else if (seg.dataset.newsSeg === 'preferLang') settings.preferLang = value;
                    else settings.view[seg.dataset.newsSeg] = value;
                });
                return;
            }
            const remove = event.target.closest('[data-news-word-remove]');
            if (remove) {
                const kind = remove.dataset.newsWordRemove;
                const word = remove.dataset.word;
                this.change(settings => { settings.keywords[kind] = settings.keywords[kind].filter(entry => entry !== word); });
                this.root.querySelector(`[data-news-word-input="${kind}"]`)?.focus();
            }
        });
        this.root.addEventListener('change', event => {
            const input = event.target;
            if (input.dataset.newsSource) {
                const id = input.dataset.newsSource;
                this.change(settings => {
                    if (input.checked) delete settings.sources[id];
                    else settings.sources[id] = false;
                });
                return;
            }
            if (input.dataset.newsSourceGroup) {
                const lang = input.dataset.newsSourceGroup;
                const ids = (this.sources || []).filter(source => (LANGS.includes(source.lang) ? source.lang : 'en') === lang).map(source => source.id);
                this.change(settings => {
                    for (const id of ids) {
                        if (input.checked) delete settings.sources[id];
                        else settings.sources[id] = false;
                    }
                });
                return;
            }
            if (input.dataset.newsRadio === 'translation') { this.change(settings => { settings.translation.mode = input.value; }); return; }
            if (input.dataset.newsRadio === 'density') { this.change(settings => { settings.view.density = input.value; }); return; }
            const name = input.dataset.newsCheck;
            if (!name) return;
            this.change(settings => {
                if (name.startsWith('list:')) settings.mine.lists[name.slice(5)] = input.checked;
                else if (name.startsWith('lang:')) settings.languages[name.slice(5)] = input.checked;
                else if (name.startsWith('kind:')) settings.kinds[name.slice(5)] = input.checked;
                else if (name.startsWith('origin:')) settings.origin[name.slice(7)] = input.checked;
                else if (name === 'followedPeople' || name === 'highRated' || name === 'openWithMineOnly') settings.mine[name] = input.checked;
                else if (name === 'spoilersHide') settings.spoilers.hide = input.checked;
                else if (name === 'summaries') settings.translation.summaries = input.checked;
                else if (name === 'showNavCount') settings.view.showNavCount = input.checked;
                else if (name === 'topCollapsed') settings.topCollapsed = input.checked;
            });
        });
        this.root.addEventListener('keydown', event => {
            const input = event.target.closest('[data-news-word-input]');
            if (!input) return;
            const kind = input.dataset.newsWordInput;
            if (event.key === 'Enter' || event.key === ',') {
                event.preventDefault();
                const word = input.value.trim();
                if (!word) return;
                this.change(settings => { settings.keywords[kind] = [...settings.keywords[kind], word]; });
                this.root.querySelector(`[data-news-word-input="${kind}"]`)?.focus();
            } else if (event.key === 'Backspace' && !input.value) {
                const words = this.current.keywords[kind];
                if (!words.length) return;
                this.change(settings => { settings.keywords[kind] = words.slice(0, -1); });
                this.root.querySelector(`[data-news-word-input="${kind}"]`)?.focus();
            }
        });
    }
}
