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
        'bookmarks_films_v1_u1',
        'recent_ratings_cache_u1',
        'news_feed_part_v1_2026-12-25',
        'catalog_page_v4_{"genre":"drama"}',
        'calendar_snapshot_v2',
        'movie_card_ratings_v4',
        'box_office_v1_weekend',
        'home_charts_v1_anime',
        'parserSearchCacheV1:animevost'
    ]) {
        assert.equal(helpers.isSafeStorageLocalCacheKey(cacheKey), true, `Must allow clearing cache key: ${cacheKey}`);
    }

    for (const protectedKey of [
        'displayMode',
        'language',
        'user',
        'id_mappings',
        'id_mappings_v2',
        'tmdb_kp_mapping_cache_v2',
        'watchProgress',
        'watch_progress_435',
        'bookmarks_cache_u1',
        'collections_cache_u1',
        'bookmark_changes_v1_u1',
        'rating_draft_v1_435',
        'watching_progress_435',
        'watchPrefs_435',
        'lastSource_435',
        'calendar_reminders_v1',
        'news_last_visit_v1',
        'mediaplayer_setup_v1',
        'mediaPlayerEnabled',
        'extension_update_settings_v1',
        'extension_update_state_v2',
        'movieExtensionSubtitleAppearanceV1',
        'seasonalDecorEnabled',
        'showAnimeRadio',
        'showGames',
        'newsSettings'
    ]) {
        assert.equal(helpers.isSafeStorageLocalCacheKey(protectedKey), false, `Must NEVER clear protected key: ${protectedKey}`);
    }

    for (const webCache of ['kp_movie_435', 'movie_sources_435', 'kp_trailer_435', 'movieExtension.sourceProbeV1']) {
        assert.equal(helpers.isSafeWebStorageCacheKey(webCache), true, `Must allow clearing localStorage cache: ${webCache}`);
    }
    for (const webProtected of ['movieExtensionLanguage', 'movieExtensionTheme', 'movieExtensionActiveSettingsPaneV1', 'movieExtension.settingsCopy', 'movieExtension.mascot', 'movieExtension.mascotOptions', 'movieExtension.mascotFriend']) {
        assert.equal(helpers.isSafeWebStorageCacheKey(webProtected), false, `Must NEVER clear protected localStorage key: ${webProtected}`);
    }
});

test('Settings HTML & JS keep the cache manager and guard focus', () => {
    const html = read('src/pages/settings/settings.html');
    const js = read('src/pages/settings/settings.js');

    assert.match(html, /id="storageCacheSection"/);
    assert.match(html, /id="storageClearCacheBtn"/);
    assert.match(js, /pane-integrations[\s\S]{0,120}!pane\.classList\.contains\('active'\)/, 'focus refresh must be scoped to active Integrations pane');
});

test('Page startup optimizations: Search early redirect, Bookmarks parallel load, Catalog tmdbService, Profile deferred head scripts', () => {
    const searchJs = read('src/pages/search/search.js');
    const redirectIdx = searchJs.indexOf("urlParams.get('movieId')");
    const authIdx = searchJs.indexOf('await this.mayStart(query)');
    assert.ok(redirectIdx > 0 && authIdx > redirectIdx, 'search.js must redirect legacy ?movieId=/?type= before it waits for the sign-in');

    const bookmarksJs = read('src/pages/bookmarks/bookmarks.js');
    assert.match(bookmarksJs, /await Promise\.all\(LISTS\.map\([\s\S]*?const isShown = this\.loaded\[name\];[\s\S]*?return isShown \? null : read;/,
        'Bookmarks reads both lists at once, and a copy on screen waits for neither');

    const catalogJs = read('src/pages/catalog/catalog.js');
    assert.match(catalogJs, /this\.tmdbService\s*=\s*typeof TMDBService !== 'undefined'/);

    const profileHtml = read('src/pages/profile/profile.html');
    assert.doesNotMatch(profileHtml, /<script src="\.\.\/\.\.\/\.\.\/libs\/firebase-/, 'Firebase libs on profile.html must be deferred');
    assert.match(profileHtml, /<script defer src="\.\.\/\.\.\/\.\.\/libs\/firebase-app-compat\.js">/);
});
