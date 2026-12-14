/**
 * Settings → «Новости», in four plain blocks and one folded: what is in the feed (sections,
 * whose film and TV, language), «Не показывать» (kinds of news, blogs, promo, words), the
 * sources, reading (text size, pictures, translation, spoilers) and «Дополнительно» (the
 * rest). Values are NewsFeedService's settings object (DEFAULT_NEWS_SETTINGS), stored locally
 * and mirrored to the profile by the service. Two hosts:
 * - Settings: a draft under the page's Save/Reset (settings.js asks isDirty(), calls save()
 *   and reset()).
 * - The «Новости» page's side panel (`autosave: true`): every change reaches the feed at once
 *   through onChange(settings) and is saved shortly after.
 * Either host passes changes made elsewhere (chrome.storage.onChanged) to applyExternal().
 */

const CATEGORIES = ['movie', 'tv', 'anime', 'other'];
// «Не показывать»: the kinds of news, the ones people most often tire of first. «Продление и
// закрытие» is one chip for two types.
const HIDE_TYPES = ['rumor', 'box_office', 'review', 'digest', 'festival', 'casting', 'release_date', 'renewal', 'trailer', 'other'];
const TYPE_ICON = {
    trailer: 'PLAY_BOX', casting: 'USERS', release_date: 'CALENDAR', renewal: 'REFRESH', cancellation: 'CLOSE',
    box_office: 'CHART_BARS', review: 'PEN', festival: 'LAUREL', digest: 'LIST', rumor: 'QUESTION', other: 'DOCUMENT'
};
const LISTS = ['plan_to_watch', 'watching', 'favorite', 'watched'];
const GROUPS = ['film_tv', 'anime', 'trailers'];
const LANGS = ['en', 'ru'];
const ORIGINS = ['all', 'foreign', 'ru_cis'];
const LANG_CHOICES = ['all', 'ru', 'en'];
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
        /** Folded blocks the user has opened. */
        this.folds = new Set();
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
            // Load local settings immediately so the pane is interactive before Firebase Auth settles.
            this.initial = this.normalize(await this.Service.loadSettings({ uid, db }));
        } catch {
            this.initial = this.normalize(null);
        }
        this.current = structuredClone(this.initial);
        this.loaded = true;
        this.render();
        this.root.removeAttribute('aria-busy');
        if (uid && db) void this.loadSources(db, uid);
        void this.loadModelState();
    }

    /** Re-sync cloud news settings & source list once Firebase Auth becomes ready. */
    async syncAccount() {
        const uid = this.getUser()?.uid || null;
        const db = this.getDb();
        if (!uid || !db) return;
        try {
            const remote = this.normalize(await this.Service.loadSettings({ uid, db }));
            if (!this.isDirty()) {
                const same = JSON.stringify(remote) === JSON.stringify(this.current);
                this.initial = remote;
                if (!same) {
                    this.current = structuredClone(remote);
                    this.render();
                }
            } else {
                this.initial = remote;
            }
        } catch { /* keep local settings */ }
        if (!this.sources) void this.loadSources(db, uid);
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

    /** Discard unsaved draft edits without writing defaults to storage. */
    discardDraft() {
        if (!this.loaded) return;
        this.current = structuredClone(this.initial);
        this.render();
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

    /** A chip that is pressed while its thing is shown (sections). */
    choice(group, key, on, label, iconName) {
        return `<button type="button" class="filter-choice" data-news-toggle="${group}" data-key="${key}" aria-pressed="${on}">${this.icon(on ? 'CHECK' : iconName)}${this.esc(label)}</button>`;
    }

    /** A chip of «Не показывать»: pressed while its news is hidden. */
    hideChip(key, hidden, label, iconName) {
        return `<button type="button" class="filter-choice ns-hide" data-news-hide="${key}" aria-pressed="${hidden}">${this.icon(hidden ? 'EYE_OFF' : iconName)}${this.esc(label)}</button>`;
    }

    check(name, checked, label) {
        return `<label class="ns-check"><input type="checkbox" data-news-check="${name}"${checked ? ' checked' : ''}><span class="ns-check__box">${this.icon('CHECK', 12)}</span><span class="ns-check__text">${this.esc(label)}</span></label>`;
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
        return `<div class="ns-tokens">
            ${words.map(word => `<span class="ns-token">${this.esc(word)}<button type="button" data-news-word-remove="${kind}" data-word="${this.esc(word)}" aria-label="${this.esc(this.t('keywords_remove', { word }))}">${this.icon('CLOSE', 14)}</button></span>`).join('')}
            <input type="text" data-news-word-input="${kind}" maxlength="60" placeholder="${this.esc(this.t('keywords_placeholder'))}" aria-label="${this.esc(kind === 'show' ? this.t('keywords_add_show') : this.t('keywords_add_hide'))}">
        </div>`;
    }

    /** A folded block that stays as the user left it across repaints. */
    fold(name, title, note, body) {
        return `<details class="ns-fold" data-news-fold="${name}"${this.folds.has(name) ? ' open' : ''}>
            <summary><span class="ns-fold__title">${this.esc(title)}</span>${note ? `<span class="ns-fold__note">${this.esc(note)}</span>` : ''}${this.icon('CHEVRON_DOWN')}</summary>
            <div class="ns-fold__body">${body}</div>
        </details>`;
    }

    sourceRow(source) {
        const on = this.current.sources[source.id] !== false;
        const letter = String(source.name || source.id).replace(/^the\s+/i, '').replace(/[^\p{L}\p{N}]/gu, '').charAt(0).toUpperCase() || '·';
        const id = `newsSource-${source.id}`;
        let status = '';
        if (source.status === 'down') {
            const since = Number(source.lastSuccessAt) || 0;
            const text = since
                ? this.t('source_down_since', { time: new Intl.DateTimeFormat(this.i18n.currentLocale === 'ru' ? 'ru-RU' : 'en-US', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(since)) })
                : this.t('source_down');
            status = `<span class="ns-src__status ns-src__status--warn" title="${this.esc(source.lastError || '')}">${this.icon('WARNING', 14)}${this.esc(text)}</span>`;
        }
        const groupKey = `news.settings_pane.group_${source.group || 'other'}`;
        const group = this.i18n.get(groupKey);
        const meta = [group && group !== groupKey ? group : this.t('group_other'), source.perDay ? this.t('per_day', { n: source.perDay }) : ''].filter(Boolean).join(' · ');
        return `<div class="ns-src" data-off="${!on}">
            <span class="ns-src__mark" aria-hidden="true">${this.esc(letter)}</span>
            <span><span class="ns-src__name" id="${this.esc(id)}">${this.esc(source.name || source.id)}</span><span class="ns-src__meta">${this.esc(meta)}</span></span>
            ${status || '<span></span>'}
            <label class="toggle-switch"><input type="checkbox" role="switch" data-news-source="${this.esc(source.id)}" aria-labelledby="${this.esc(id)}"${on ? ' checked' : ''}><span class="toggle-slider"></span></label>
        </div>`;
    }

    sourcesByLang(lang) {
        const order = source => {
            const index = GROUPS.indexOf(source.group);
            return index === -1 ? GROUPS.length : index;
        };
        return (this.sources || [])
            .filter(source => (LANGS.includes(source.lang) ? source.lang : 'en') === lang)
            .sort((a, b) => order(a) - order(b));
    }

    sourcesBlock() {
        if (this.sources === null) return '<div class="app-loader app-loader--inline" role="status"><span class="app-loader__indicator" aria-hidden="true"></span></div>';
        if (!this.sources.length) return `<p class="ns-hint">${this.esc(this.t('sources_empty'))}</p>`;
        return LANGS.map(lang => {
            const list = this.sourcesByLang(lang);
            if (!list.length) return '';
            const on = list.filter(source => this.current.sources[source.id] !== false).length;
            const languageOff = !this.current.languages[lang];
            const id = `newsSourcesLang-${lang}`;
            const body = `<div class="ns-lang-head">
                    <span class="ns-lang-head__title" id="${id}">${this.esc(this.t('sources_all'))}</span>
                    <label class="toggle-switch"><input type="checkbox" role="switch" data-news-source-group="${lang}" aria-labelledby="${id}"${on === list.length ? ' checked' : ''}><span class="toggle-slider"></span></label>
                </div>${list.map(source => this.sourceRow(source)).join('')}`;
            return this.fold(`sources-${lang}`, this.t(`sources_${lang}`), languageOff ? this.t('sources_lang_off') : this.t('sources_on', { on, total: list.length }), body);
        }).join('');
    }

    originValue(origin) {
        if (origin.foreign && origin.ru_cis) return 'all';
        return origin.ru_cis ? 'ru_cis' : 'foreign';
    }

    languageValue(languages) {
        if (languages.en && languages.ru) return 'all';
        return languages.ru ? 'ru' : 'en';
    }

    render() {
        if (!this.root) return;
        const s = this.current;
        const focus = document.activeElement && this.root.contains(document.activeElement) ? this.focusKey(document.activeElement) : null;
        const scrollers = [...this.root.querySelectorAll('.ns-fold__body')].map(node => node.scrollTop);
        const pair = this.translationPair();
        if (this.modelPair && this.modelPair !== `${pair.from}_${pair.to}`) { this.modelPair = `${pair.from}_${pair.to}`; void this.loadModelState(); }
        const modelText = { available: 'model_available', downloadable: 'model_downloadable', downloading: 'model_downloading', unavailable: 'model_unavailable' }[this.model];
        const bothLanguages = LANGS.every(lang => s.languages[lang]);
        this.root.innerHTML = `
            ${this.showHeader ? `<div class="pane-header">
                <h2>${this.esc(this.t('title'))}</h2>
                <p>${this.esc(this.t('description'))}</p>
            </div>` : ''}

            <div class="settings-section">
                <h3 class="section-title">${this.icon('FILTER', 20)}${this.esc(this.t('feed_title'))}</h3>
                <div class="ns-sub">${this.esc(this.t('categories'))}</div>
                <div class="filter-choices" role="group" aria-label="${this.esc(this.t('categories'))}">
                    ${CATEGORIES.map(category => this.choice('categories', category, s.categories[category], this.news(`cat_${category}`), 'FILM')).join('')}
                </div>
                <div class="ns-stack ns-stack--gap">
                    ${this.segRow('origin', this.originValue(s.origin), this.t('origin_title'), this.t('origin_hint'), ORIGINS.map(key => [key, this.t(`origin_${key}`)]))}
                    ${this.segRow('lang', this.languageValue(s.languages), this.t('lang_title'), this.t('lang_text'), LANG_CHOICES.map(key => [key, this.t(`lang_${key}`)]))}
                    ${bothLanguages ? this.segRow('preferLang', s.preferLang, this.t('prefer_title'), '', PREFER.map(key => [key, this.t(`prefer_${key}`)])) : ''}
                </div>
            </div>

            <div class="settings-section">
                <h3 class="section-title">${this.icon('EYE_OFF', 20)}${this.esc(this.t('hide_title'))}</h3>
                <p class="section-description">${this.esc(this.t('hide_text'))}</p>
                <div class="filter-choices" role="group" aria-label="${this.esc(this.t('hide_title'))}">
                    ${HIDE_TYPES.map(type => this.hideChip(`type:${type}`, s.types[type] === false, this.news(`type_${type}`), TYPE_ICON[type])).join('')}
                    ${this.hideChip('kind:blog', !s.kinds.blog, this.t('hide_blog'), 'PEN')}
                    ${this.hideChip('kind:promo', !s.kinds.promo, this.t('hide_promo'), 'FLAG')}
                </div>
                <div class="ns-sub">${this.esc(this.t('hide_words'))}</div>
                ${this.keywords('hide', s.keywords.hide)}
                <p class="ns-hint">${this.esc(this.t('hide_words_text'))}</p>
            </div>

            <div class="settings-section">
                <h3 class="section-title">${this.icon('LINK', 20)}${this.esc(this.t('sources_title'))}</h3>
                <p class="section-description">${this.esc(this.t('sources_text'))}</p>
                <div class="ns-folds">${this.sourcesBlock()}</div>
            </div>

            <div class="settings-section">
                <h3 class="section-title">${this.icon('GRID', 20)}${this.esc(this.t('reading_title'))}</h3>
                <div class="ns-stack">
                    ${this.segRow('textSize', s.view.textSize, this.t('text_size'), '', [['s', this.t('text_size_s')], ['m', this.t('text_size_m')], ['l', this.t('text_size_l')]])}
                    ${this.segRow('images', s.view.images, this.t('images'), '', [['all', this.t('images_all')], ['top', this.t('images_top')], ['none', this.t('images_none')]])}
                    ${this.segRow('translation', s.translation.mode, this.t('translation_title'), modelText ? this.t(modelText, { pair: this.t(`pair_${pair.from}_${pair.to}`) }) : this.t('translation_text'), [['original', this.t('tr_original')], ['button', this.t('tr_button')], ['auto_titles', this.t('tr_auto')]])}
                    ${this.toggleRow('spoilersHide', s.spoilers.hide, this.t('spoilers_hide'), this.t('spoilers_hide_text'))}
                    ${s.spoilers.hide ? this.segRow('spoilerScope', s.spoilers.scope, this.t('spoilers_scope'), '', [['watching', this.t('scope_watching')], ['mine', this.t('scope_mine')], ['all', this.t('scope_all')]]) : ''}
                </div>
            </div>

            <div class="ns-folds">${this.fold('more', this.t('more_title'), this.t('more_note'), `
                <div class="ns-sub">${this.esc(this.t('mine_title'))}</div>
                <p class="ns-hint ns-hint--top">${this.esc(this.t('mine_text'))}</p>
                <div class="ns-checks" role="group" aria-label="${this.esc(this.t('mine_title'))}">
                    ${LISTS.map(list => this.check(`list:${list}`, s.mine.lists[list], this.news(`list_${list}`))).join('')}
                </div>
                <div class="ns-stack ns-stack--gap">${this.toggleRow('openWithMineOnly', s.mine.openWithMineOnly, this.t('mine_default'), '')}</div>
                <div class="ns-sub">${this.esc(this.t('keywords_show'))}</div>
                ${this.keywords('show', s.keywords.show)}
                <p class="ns-hint">${this.esc(this.t('keywords_show_text'))}</p>
                <div class="ns-sub">${this.esc(this.t('view_title'))}</div>
                <div class="ns-stack">
                    ${this.segRow('spacing', s.view.spacing, this.t('spacing'), '', [['dense', this.t('spacing_dense')], ['normal', this.t('spacing_normal')], ['roomy', this.t('spacing_roomy')]])}
                    ${this.toggleRow('summary', s.view.summary, this.t('summary'), '')}
                    ${this.segRow('expandFirst', s.view.expandFirst, this.t('expand_first'), '', [['media', this.t('expand_media')], ['text', this.t('expand_text')]])}
                    ${this.segRow('readOn', s.view.readOn, this.t('read_on'), '', [['open', this.t('read_open')], ['scroll', this.t('read_scroll')]])}
                    ${s.translation.mode !== 'original' ? this.toggleRow('summaries', s.translation.summaries, this.t('tr_summaries'), '') : ''}
                    ${this.toggleRow('showNavCount', s.view.showNavCount, this.t('nav_count'), '')}
                    ${this.toggleRow('topCollapsed', s.topCollapsed, this.t('top_collapsed'), '')}
                </div>`)}</div>`;
        this.root.querySelectorAll('.ns-fold__body').forEach((node, index) => { node.scrollTop = scrollers[index] || 0; });
        if (focus) this.root.querySelector(focus)?.focus({ preventScroll: true });
        this.bind();
    }

    /** A selector that finds the same control after a repaint. */
    focusKey(element) {
        for (const name of ['data-news-toggle', 'data-news-hide', 'data-news-check', 'data-news-seg', 'data-news-source', 'data-news-source-group', 'data-news-word-input']) {
            if (!element.hasAttribute(name)) continue;
            const value = CSS.escape(element.getAttribute(name));
            if (name === 'data-news-toggle') return `[data-news-toggle="${value}"][data-key="${CSS.escape(element.dataset.key)}"]`;
            if (name === 'data-news-seg') return `[data-news-seg="${value}"][data-value="${CSS.escape(element.dataset.value)}"]`;
            return `[${name}="${value}"]`;
        }
        return null;
    }

    /** One value of a segmented row into the settings. */
    applySeg(settings, name, value) {
        if (name === 'origin') settings.origin = { foreign: value !== 'ru_cis', ru_cis: value !== 'foreign' };
        else if (name === 'lang') settings.languages = { en: value !== 'ru', ru: value !== 'en' };
        else if (name === 'preferLang') settings.preferLang = value;
        else if (name === 'spoilerScope') settings.spoilers.scope = value;
        else if (name === 'translation') settings.translation.mode = value;
        else settings.view[name] = value;
    }

    /** «Не показывать»: a type (renewals carry cancellations with them) or a kind of material. */
    applyHide(settings, key) {
        const [group, name] = key.split(':');
        if (group === 'kind') { settings.kinds[name] = !settings.kinds[name]; return; }
        const shown = settings.types[name] === false;
        settings.types[name] = shown;
        if (name === 'renewal') settings.types.cancellation = shown;
    }

    bind() {
        if (this.bound) return;
        this.bound = true;
        // <details> does not bubble `toggle`; it is caught on the way down.
        this.root.addEventListener('toggle', event => {
            const name = event.target.dataset?.newsFold;
            if (!name) return;
            if (event.target.open) this.folds.add(name); else this.folds.delete(name);
        }, true);
        this.root.addEventListener('click', event => {
            const toggle = event.target.closest('[data-news-toggle]');
            if (toggle) {
                const { newsToggle: group, key } = toggle.dataset;
                this.change(settings => { settings[group][key] = !settings[group][key]; });
                return;
            }
            const hide = event.target.closest('[data-news-hide]');
            if (hide) {
                this.change(settings => this.applyHide(settings, hide.dataset.newsHide));
                return;
            }
            const seg = event.target.closest('[data-news-seg]');
            if (seg) {
                this.change(settings => this.applySeg(settings, seg.dataset.newsSeg, seg.dataset.value));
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
                const ids = this.sourcesByLang(input.dataset.newsSourceGroup).map(source => source.id);
                this.change(settings => {
                    for (const id of ids) {
                        if (input.checked) delete settings.sources[id];
                        else settings.sources[id] = false;
                    }
                });
                return;
            }
            const name = input.dataset.newsCheck;
            if (!name) return;
            this.change(settings => {
                if (name.startsWith('list:')) settings.mine.lists[name.slice(5)] = input.checked;
                else if (name === 'openWithMineOnly') settings.mine.openWithMineOnly = input.checked;
                else if (name === 'spoilersHide') settings.spoilers.hide = input.checked;
                else if (name === 'summaries') settings.translation.summaries = input.checked;
                else if (name === 'showNavCount') settings.view.showNavCount = input.checked;
                else if (name === 'summary') settings.view.summary = input.checked;
                else if (name === 'topCollapsed') settings.topCollapsed = input.checked;
            });
        });
        const addWord = input => {
            const kind = input.dataset.newsWordInput;
            const word = input.value.trim();
            if (!word) return false;
            this.change(settings => { settings.keywords[kind] = [...settings.keywords[kind], word]; });
            return true;
        };
        this.root.addEventListener('keydown', event => {
            const input = event.target.closest('[data-news-word-input]');
            if (!input) return;
            const kind = input.dataset.newsWordInput;
            if (event.key === 'Enter' || event.key === ',') {
                event.preventDefault();
                if (addWord(input)) this.root.querySelector(`[data-news-word-input="${kind}"]`)?.focus();
            } else if (event.key === 'Backspace' && !input.value) {
                const words = this.current.keywords[kind];
                if (!words.length) return;
                this.change(settings => { settings.keywords[kind] = words.slice(0, -1); });
                this.root.querySelector(`[data-news-word-input="${kind}"]`)?.focus();
            }
        });
        // A word typed and left without Enter is still wanted.
        this.root.addEventListener('focusout', event => {
            const input = event.target.closest?.('[data-news-word-input]');
            if (input?.isConnected) addWord(input);
        });
    }
}
