const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('Settings safe cache manager allowlist never matches user settings, auth, progress, bookmarks, or ID mappings', () => {
    const src = read('src/pages/settings/settings.js');
    const match = src.match(/(const SAFE_LOCAL_STORAGE_CACHE_PREFIXES[\s\S]*?function formatByteSize[\s\S]*?\n\})/);
    assert.ok(match, 'safe cache key helpers must exist in settings.js');
    const helpers = new Function(`${match[1]}; return { isSafeStorageLocalCacheKey, isSafeWebStorageCacheKey, formatByteSize };`)();

    for (const cacheKey of [
        'local_movie_cache_435',
        'slim_movie_435',
        'profile_cache_img_u1_avatar',
        'profile_cache_img_index',
        'person_details_v3_tmdb:24',
        'home_discovery_cache_v16',
        'admin_ratings_cache_v2',
        'the_numbers_box_office_v2_123',
        'kp_movie_poster_html_v3_435',
        'ratings_text_cache'
    ]) {
        assert.equal(helpers.isSafeStorageLocalCacheKey(cacheKey), true, `Must allow clearing cache key: ${cacheKey}`);
    }

    for (const protectedKey of [
        'displayMode',
        'language',
        'user',
        'id_mappings',
        'id_mappings_v2',
        'watchProgress',
        'watch_progress_435',
        'bookmarks_cache_u1',
        'collections_cache_u1',
        'mediaplayer_setup_v1',
        'mediaPlayerEnabled',
        'extension_update_settings_v1',
        'extension_update_state_v2',
        'movieExtensionSubtitleAppearanceV1',
        'seasonalDecorEnabled',
        'showAnimeRadio',
        'showGames',
        'news_settings_v1'
    ]) {
        assert.equal(helpers.isSafeStorageLocalCacheKey(protectedKey), false, `Must NEVER clear protected key: ${protectedKey}`);
    }

    for (const webCache of ['kp_movie_435', 'movie_sources_435', 'kp_trailer_435', 'movieExtension.sourceProbeV1']) {
        assert.equal(helpers.isSafeWebStorageCacheKey(webCache), true, `Must allow clearing localStorage cache: ${webCache}`);
    }
    for (const webProtected of ['movieExtensionLanguage', 'movieExtensionTheme', 'movieExtensionActiveSettingsPaneV1', 'movieExtensionMediaPlayerEnabledHintV1']) {
        assert.equal(helpers.isSafeWebStorageCacheKey(webProtected), false, `Must NEVER clear protected localStorage key: ${webProtected}`);
    }
});

test('Settings HTML & JS keep the cache manager and guard focus/cancel', () => {
    const html = read('src/pages/settings/settings.html');
    const js = read('src/pages/settings/settings.js');

    assert.match(html, /id="storageCacheSection"/);
    assert.match(html, /id="storageClearCacheBtn"/);
    assert.match(js, /newsPane\?\.discardDraft\?\.\(\)/, 'cancel dialog must discard NewsSettingsPane draft');
    assert.match(js, /pane-integrations[\s\S]{0,120}!pane\.classList\.contains\('active'\)/, 'focus refresh must be scoped to active Integrations pane');
});

test('Page startup optimizations: Search early redirect, Bookmarks parallel load, Catalog tmdbService, Profile deferred head scripts', () => {
    const searchJs = read('src/pages/search/search.js');
    const redirectIdx = searchJs.indexOf("urlParams.get('movieId')");
    const authIdx = searchJs.indexOf('await firebaseManager.waitForAuthReady()');
    assert.ok(redirectIdx > 0 && authIdx > redirectIdx, 'search.js must redirect legacy ?movieId=/?type= before waitForAuthReady');

    const bookmarksJs = read('src/pages/bookmarks/bookmarks.js');
    assert.match(bookmarksJs, /if \(initialLoads\.length > 0\) await Promise\.all\(initialLoads\)/);

    const catalogJs = read('src/pages/catalog/catalog.js');
    assert.match(catalogJs, /this\.tmdbService\s*=\s*typeof TMDBService !== 'undefined'/);

    const profileHtml = read('src/pages/profile/profile.html');
    assert.doesNotMatch(profileHtml, /<script src="\.\.\/\.\.\/\.\.\/libs\/firebase-/, 'Firebase libs on profile.html must be deferred');
    assert.match(profileHtml, /<script defer src="\.\.\/\.\.\/\.\.\/libs\/firebase-app-compat\.js">/);
});
