/**
 * «Новости» page and Settings → «Новости»: every text key the page and the pane ask for
 * exists in both languages, the page loads what it uses in the right order, and the bar
 * links to it from «Афиша».
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

(async () => {
    const { locales } = await import(path.join(root, 'src/shared/i18n/locales.js').replace(/\\/g, '/').replace(/^([A-Z]):/, 'file:///$1:'));
    const page = read('src/pages/news/news.js');
    const pane = read('src/pages/settings/NewsSettingsPane.js');

    const keysOf = (source, pattern) => [...source.matchAll(pattern)].map(match => match[1]);
    const pageKeys = new Set([
        ...keysOf(page, /\bt\('([a-z_]+)'/g),
        ...keysOf(page, /\bplural\('([a-z_]+)'/g).flatMap(key => [`${key}_one`, `${key}_other`])
    ]);
    const paneKeys = new Set(keysOf(pane, /this\.t\('([a-z_]+)'/g));
    const paneNewsKeys = new Set(keysOf(pane, /this\.news\('([a-z_]+)'/g));

    // Keys built from values.
    const categories = ['all', 'movie', 'tv', 'anime', 'other'];
    const types = ['trailer', 'casting', 'release_date', 'renewal', 'cancellation', 'box_office', 'review', 'festival', 'digest', 'rumor', 'other'];
    const lists = ['plan_to_watch', 'watching', 'favorite', 'watched'];
    for (const category of categories) pageKeys.add(`cat_${category}`);
    for (const type of types) { pageKeys.add(`type_${type}`); pageKeys.add(`one_${type}`); }
    for (const list of lists) pageKeys.add(`list_${list}`);
    for (const group of ['film_tv', 'anime', 'trailers', 'other']) paneKeys.add(`group_${group}`);
    for (const key of ['model_available', 'model_downloadable', 'model_downloading', 'model_unavailable']) paneKeys.add(key);
    for (const lang of ['en', 'ru']) {
        for (const key of [`lang_${lang}`, `lang_title_${lang}`, `translated_note_${lang}`]) pageKeys.add(key);
        for (const key of [`lang_${lang}`, `sources_${lang}`]) paneKeys.add(key);
    }
    for (const kind of ['blog', 'promo']) pageKeys.add(`kind_${kind}`);
    // Keys chosen by a condition (`t(page ? 'text_from_page' : 'text_from_rss')`).
    for (const key of ['text_from_page', 'text_from_rss', 'summary_only', 'headline_only', 'play_trailer', 'play_video', 'trailer', 'video',
        'search_empty_title', 'search_empty_text', 'view_label', 'view_issue', 'view_issue_hint', 'view_feed', 'view_feed_hint',
        'section_dates', 'section_brief', 'section_stories', 'section_stories_note', 'section_trailers', 'section_anime', 'aside_list', 'aside_offtopic', 'aside_promo', 'open_youtube', 'open_site', 'menu_mark_read', 'menu_mark_unread', 'translate_unavailable', 'translate_failed']) pageKeys.add(key);
    // One choice of three: «Чьё кино» and the language of outlets.
    for (const origin of ['all', 'foreign', 'ru_cis']) paneKeys.add(`origin_${origin}`);
    paneKeys.add('lang_all');
    for (const prefer of ['ru', 'original', 'earliest']) paneKeys.add(`prefer_${prefer}`);
    for (const pair of ['en_ru', 'ru_en']) paneKeys.add(`pair_${pair}`);

    for (const lang of ['en', 'ru']) {
        const news = locales[lang].news;
        assert.ok(news, `${lang}: news block`);
        for (const key of [...pageKeys, ...paneNewsKeys]) assert.ok(typeof news[key] === 'string' && news[key], `${lang}: news.${key}`);
        for (const key of paneKeys) assert.ok(typeof news.settings_pane[key] === 'string' && news.settings_pane[key], `${lang}: news.settings_pane.${key}`);
        assert.ok(locales[lang].navbar.news, `${lang}: navbar.news`);
        assert.ok(locales[lang].settings.nav.news, `${lang}: settings.nav.news`);
    }
    // Russian counts need every plural form.
    for (const key of ['new_count', 'also', 'outlets_head', 'publications', 'from_outlets']) {
        for (const form of ['one', 'few', 'many', 'other']) assert.ok(locales.ru.news[`${key}_${form}`], `ru: news.${key}_${form}`);
    }

    // The page: theme and cursor first, the data service before the module, no inline script.
    const html = read('src/pages/news/news.html');
    assert.match(html, /ThemeService\.js"><\/script>\s*<script src="[^"]*CursorService\.js"><\/script>/);
    assert.ok(html.indexOf('NewsFeedService.js') < html.indexOf('news.js"'), 'NewsFeedService loads before the page module');
    assert.ok(html.indexOf('Icons.js') > 0 && html.indexOf('Navigation.js') > 0 && html.indexOf('player.config.js') > 0);
    assert.doesNotMatch(html, /<script>(?!<\/script>)/, 'no inline scripts (the extension CSP forbids them)');

    // The page reads only through NewsFeedService, and feed text goes through esc().
    assert.doesNotMatch(page, /\.collection\(/, 'the page reads through NewsFeedService only');
    assert.doesNotMatch(page, /\$\{(?:item|entry)\.(?:title|summary|url)\}/, 'item text and links are escaped');

    // «Афиша» → «Новости», with its count, and Settings has the pane.
    const nav = read('src/shared/components/Navigation.js');
    assert.match(nav, /data-page="news"/);
    assert.match(nav, /data-news-count/);
    assert.match(nav, /id="navAfishaDot"/);
    assert.match(nav, /case 'news':\s*return chrome\.runtime\.getURL\('src\/pages\/news\/news\.html'\)/);
    const settingsHtml = read('src/pages/settings/settings.html');
    assert.match(settingsHtml, /data-target="news"/);
    assert.match(settingsHtml, /id="pane-news"/);
    assert.ok(settingsHtml.indexOf('NewsFeedService.js') > 0);
    const settingsJs = read('src/pages/settings/settings.js');
    assert.match(settingsJs, /await newsPane\.reset\(\)/, 'the page\'s reset covers the news');
    assert.match(settingsJs, /newsPane\.flush\(\)/, 'a change made right before leaving the page is saved');

    // Settings v2 in the pane: the service's normalized settings, and the translation pair.
    const Service = require(path.join(root, 'src/shared/services/NewsFeedService.js'));
    globalThis.NewsFeedService = Service;
    const paneModule = await import(path.join(root, 'src/pages/settings/NewsSettingsPane.js').replace(/\\/g, '/').replace(/^([A-Z]):/, 'file:///$1:'));
    const makePane = (locale = 'ru') => new paneModule.NewsSettingsPane({ root: null, i18n: { currentLocale: locale, get: key => key } });
    const ruPane = makePane();
    const defaults = ruPane.normalize(null);
    assert.deepStrictEqual(defaults, Service.normalizeNewsSettings(null), 'the pane normalizes through the service');
    assert.deepStrictEqual(defaults.languages, { en: true, ru: true });
    assert.strictEqual(defaults.preferLang, 'ru');
    assert.deepStrictEqual(defaults.origin, { foreign: true, ru_cis: false });
    assert.deepStrictEqual(defaults.kinds, { editorial: true, blog: false, promo: false });
    assert.strictEqual(defaults.types.digest, true);
    const asked = ruPane.normalize({ languages: { en: false, ru: true }, preferLang: 'earliest', origin: { ru_cis: true }, kinds: { blog: true }, types: { digest: false } });
    assert.deepStrictEqual(asked.languages, { en: false, ru: true });
    assert.strictEqual(asked.preferLang, 'earliest');
    assert.deepStrictEqual(asked.origin, { foreign: true, ru_cis: true });
    assert.deepStrictEqual(asked.kinds, { editorial: true, blog: true, promo: false });
    assert.strictEqual(asked.types.digest, false);
    assert.deepStrictEqual(ruPane.translationPair(), { from: 'en', to: 'ru' });
    assert.deepStrictEqual(makePane('en').translationPair(), { from: 'ru', to: 'en' });
    assert.doesNotMatch(pane, /V2_DEFAULTS|serviceKnowsV2/, 'no settings v1 compatibility left in the pane');

    // The page reads the lead publication from the service's display fields.
    for (const field of ['displayLang', 'displayKind', 'displayTitle', 'displaySummary', 'displayImage', 'displayPublishedAt', 'displayIsStoredMain']) {
        assert.ok(page.includes(field), `page uses ${field}`);
    }
    const story = {
        id: 'story', sourceId: 'variety', url: 'https://variety.com/a', title: 'Lead in English', summary: 'English teaser', lang: 'en', kind: 'editorial',
        publishedAt: '2026-06-15T08:00:00Z', category: 'movie', types: ['casting'], titles: [],
        also: [{ sourceId: 'kinonews', url: 'https://kinonews.ru/a', title: 'По-русски', summary: 'Анонс', lang: 'ru', kind: 'editorial', publishedAt: '2026-06-15T09:00:00Z' }]
    };
    const lead = preferLang => Service.filterNewsItems([story], { preferLang }).items[0];
    assert.strictEqual(lead('ru').displayLang, 'ru');
    assert.strictEqual(lead('ru').displayTitle, 'По-русски');
    assert.strictEqual(lead('ru').displayIsStoredMain, false);
    assert.strictEqual(lead('original').displayLang, 'en');
    assert.strictEqual(lead('earliest').displaySourceId, 'variety');

    // «Only Russian, and English news stayed»: an open «Новости» tab kept its own copy of the
    // settings (no storage listener) and its item menu saved that old copy
    // over the newer one. Now the tab follows chrome.storage.onChanged and every write it makes
    // starts from the stored settings.
    assert.match(page, /chrome\.storage\.onChanged\.addListener\(\(changes, area\) => \{\s*const change = changes\[SETTINGS_KEY\]/, 'the page follows settings saved elsewhere');
    assert.match(page, /async function updateSettings\(mutate\) \{[\s\S]*?chrome\.storage\.local\.get\(SETTINGS_KEY\)/, 'the page changes the newest stored settings');
    assert.doesNotMatch(page, /saveSettings\(\{ \.\.\.state\.settings/, 'no save of this tab\'s copy');
    assert.doesNotMatch(page, /structuredClone\(state\.settings\);\s*next\./, 'no save of this tab\'s copy');
    assert.match(settingsJs, /newsPane\.applyExternal\(newsSettings\.newValue\)/, 'Settings follows the page');
    // Russian only, with English news in the feed: hidden after the settings arrive.
    const mixed = [
        { ...story, id: 'en-only', also: [], lang: 'en' },
        { ...story, id: 'ru-only', sourceId: 'kinonews', lang: 'ru', also: [] },
        story
    ];
    const ruOnly = Service.filterNewsItems(mixed, { languages: { en: false, ru: true } });
    assert.deepStrictEqual(ruOnly.items.map(item => [item.id, item.displayLang]), [['ru-only', 'ru'], ['story', 'ru']]);
    assert.strictEqual(ruOnly.hidden.language, 1);

    // The pane follows changes made elsewhere; one made here that is still on its way to storage stays.
    const originalSave = Service.saveSettings;
    const originalLoad = Service.loadSettings;
    const saved = [];
    Service.saveSettings = async value => { saved.push(value); return Service.normalizeNewsSettings(value); };
    const following = makePane();
    following.loaded = true;
    following.applyExternal({ languages: { en: false, ru: true } });
    assert.deepStrictEqual(following.current.languages, { en: false, ru: true });
    following.change(settings => { settings.kinds.blog = true; });
    following.applyExternal({ languages: { en: true, ru: true } });
    assert.strictEqual(following.current.kinds.blog, true, 'the change made here stays');
    await following.flush();
    assert.strictEqual(saved.at(-1).kinds.blog, true);

    // Every change goes to the feed at once and is saved by itself.
    const changes = [];
    const pressed = new paneModule.NewsSettingsPane({ root: null, i18n: { currentLocale: 'ru', get: key => key }, onChange: value => changes.push(value) });
    pressed.change(settings => { settings.languages.en = false; });
    assert.strictEqual(changes.length, 0, 'a press before the stored settings came changes nothing');
    pressed.loaded = true;
    saved.length = 0;
    pressed.change(settings => { settings.languages.en = false; });
    assert.strictEqual(changes.at(-1).languages.en, false, 'the feed gets the change at once');
    await pressed.flush();
    assert.strictEqual(saved.length, 1);
    assert.strictEqual(saved[0].languages.en, false);
    assert.strictEqual(pressed.isDirty(), false);

    // Refused by storage: the pane and the feed get the former settings back and the reason is told.
    const toasts = [];
    globalThis.Utils = { showToast: (...args) => toasts.push(args) };
    let kept = structuredClone(saved[0]);
    const warn = console.warn;
    console.warn = () => {};
    Service.saveSettings = async () => { throw new Error('QUOTA_BYTES quota exceeded'); };
    Service.loadSettings = async () => kept;
    pressed.change(settings => { settings.kinds.blog = true; });
    assert.strictEqual(await pressed.save(), false);
    assert.strictEqual(pressed.current.kinds.blog, false);
    assert.strictEqual(changes.at(-1).kinds.blog, false);
    assert.deepStrictEqual(toasts, [['settings.save_failed', 'error']]);
    // Only the profile's copy failed: this browser keeps the change, so it stays without a complaint.
    Service.saveSettings = async value => { kept = structuredClone(value); throw new Error('unavailable'); };
    pressed.change(settings => { settings.kinds.blog = true; });
    assert.strictEqual(await pressed.save(), true);
    assert.strictEqual(pressed.current.kinds.blog, true);
    assert.strictEqual(toasts.length, 1);
    console.warn = warn;
    delete globalThis.Utils;
    Service.saveSettings = originalSave;
    Service.loadSettings = originalLoad;

    // The page translates into the extension's language and only items in another one.
    assert.doesNotMatch(page, /sourceLanguage:\s*'en'|targetLanguage:\s*'ru'/, 'no fixed en → ru pair');
    assert.match(page, /const translationWanted = item => state\.settings\.translation\.mode !== 'original' && itemLang\(item\) !== uiLang\(\);/);
    assert.match(page, /lang="\$\{itemLang\(item\)\}"/, 'headline lang follows the item');

    // The Russian headline and digest of the server are named as the AI's work, with the original beside them.
    assert.match(page, /translated\?\.server \? `<p class="news-reader__src">\$\{esc\(t\('ai_note', \{ source, title: itemTitle\(item\) \}\)\)\}/, 'AI text says what it is');

    // The open news stands in the middle of the window and closes by Esc and by a press beside it; inside
    // <main>, so it follows the text size.
    assert.match(page, /if \(isPressOutside && event\.target === readerDialog\(\)\) closeReader\(\);/);
    assert.match(html, /<dialog class="news-reader" id="newsReader" aria-labelledby="newsReaderTitle"><\/dialog>\s*<\/main>/);
    assert.match(page, /event\.key === 'Escape'\) event\.preventDefault\(\)/, 'Esc of an open menu does not close the panel under it');
    // One place for the saved settings: no «Вид» popover and no column of sources on the page.
    const markup = read('src/pages/news/news.html');
    for (const gone of ['newsViewBtn', 'newsViewMenu', 'newsSide', 'newsMarkAll', 'newsTopStories']) {
        assert.ok(!markup.includes(gone) && !page.includes(gone), `${gone} is gone from the page`);
    }
    assert.match(page, /case 'hide-title':[\s\S]*?settings\.keywords\.hide\.push/, '«Не показывать про…» adds the title to the words to hide');

    console.log('News page tests passed: locale keys in both languages, page scripts, «Афиша» entry, the Settings pane, settings v2 and the lead publication');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
