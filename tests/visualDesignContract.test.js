const assert = require('assert');
const fs = require('fs');

const files = {
    tokens: 'src/shared/styles/tokens.css',
    theme: 'src/shared/styles/theme.css',
    common: 'src/shared/styles/common.css',
    // The extension's own typefaces: Inter for text, Onest for headings.
    fonts: 'src/shared/styles/fonts.css',
    components: 'src/shared/styles/components.css',
    filterControls: 'src/shared/styles/filter-controls.css',
    // Awards and nominations on the film and person pages (AwardsList.js).
    awards: 'src/shared/styles/awards.css',
    home: 'src/pages/home/home.css',
    catalog: 'src/pages/catalog/catalog.css',
    downloads: 'src/pages/downloads/downloads.css',
    // «Прокат»: The Numbers charts; colour only from posters and up/down marks.
    boxOffice: 'src/pages/box-office/box-office.css',
    // «Новости»: one column of news; colour only from the news pictures and posters.
    news: 'src/pages/news/news.css',
    // Salvo's page chrome (zalp.js draws the game scene itself).
    zalp: 'src/pages/zalp/zalp.css',
    // «Сеанс года»: the year in review; colour only from posters and photos, neutral share-card grounds.
    yearReview: 'src/shared/styles/year-review.css',
    // The story's stage and one stylesheet per scene (YearReviewStory.js loads them itself).
    yearReviewStage: 'src/shared/styles/year-review/stage.css',
    yearReviewOpen: 'src/shared/styles/year-review/open.css',
    yearReviewTime: 'src/shared/styles/year-review/time.css',
    yearReviewRhythm: 'src/shared/styles/year-review/rhythm.css',
    yearReviewGenre: 'src/shared/styles/year-review/genre.css',
    yearReviewPeople: 'src/shared/styles/year-review/people.css',
    yearReviewGuess: 'src/shared/styles/year-review/guess.css',
    yearReviewRoom: 'src/shared/styles/year-review/room.css',
    yearReviewTemper: 'src/shared/styles/year-review/temper.css',
    yearReviewFilm: 'src/shared/styles/year-review/film.css',
    yearReviewGeo: 'src/shared/styles/year-review/geo.css',
    yearReviewFriend: 'src/shared/styles/year-review/friend.css',
    yearReviewMarathon: 'src/shared/styles/year-review/marathon.css',
    yearReviewType: 'src/shared/styles/year-review/type.css',
    yearReviewCredits: 'src/shared/styles/year-review/credits.css',
    yearReviewFinal: 'src/shared/styles/year-review/final.css',
};

const migrationGuardFiles = {
    admin: 'src/shared/styles/admin.css',
    movieCard: 'src/shared/styles/movie-card.css',
    player: 'src/shared/styles/player.css',
    profile: 'src/shared/styles/profile.css',
    ratings: 'src/shared/styles/ratings.css',
    search: 'src/shared/styles/search.css',
    random: 'src/pages/random/random.css',
    popup: 'src/shared/styles/popup.css',
    scrollbars: 'src/shared/styles/scrollbars.css',
    cursors: 'src/shared/styles/cursors.css',
    reportWidget: 'src/shared/styles/report-widget.css',
    movieDetails: 'src/pages/movie-details/movie-details.css',
    // «Видео и кадры» on Movie Details (CreditsAndVideos.js): monochrome, colour only from pictures.
    movieDetailsMedia: 'src/pages/movie-details/media-block.css',
    // The shared rating dialog (RatingDialog.js); its rules moved here from movie-details.css.
    ratingDialog: 'src/shared/styles/rating-dialog.css',
    personDetails: 'src/pages/person-details/person-details.css',
    studio: 'src/pages/studio/studio.css',
    live: 'src/pages/live/live.css',
    liveYoutubePlayer: 'src/pages/live/youtube-player.css',
    hdrezkaProbe: 'src/pages/hdrezka-probe/hdrezka-probe.css',
};

const exceptionScopedFiles = [
    // Game boards: hits keep the semantic danger red, always drawn as a cross.
    'src/pages/battleship/battleship.css',
    // Chess: porcelain and obsidian piece glyphs and the flat board's stone squares.
    'src/pages/chess/chess.css',
    // «Мини-игры» page: each catalogue card's art carries its game's colours; the chrome uses tokens.
    'src/pages/games/games.css',
    // Announce stamp scene: the stamp body and its ink are content; the panel uses tokens.
    'src/pages/movie-details/announce-stamp/announce-stamp.css',
    'src/pages/bookmarks/bookmarks.css',
    'src/pages/calendar/calendar.css',
    'src/pages/settings/settings.css',
    'src/shared/styles/GamesModal.css',
    'src/shared/styles/WordGuessGame.css',
    'src/shared/styles/achievements.css',
    'src/shared/styles/back-to-top.css',
    // The cat trail: the night scene inside .cat-scene is content art; its dialog uses tokens.
    'src/shared/styles/cat-den.css',
    'src/shared/styles/comments.css',
    'src/shared/styles/custom-picker.css',
    'src/shared/styles/full-page-auth.css',
    'src/shared/styles/image-lightbox.css',
    // The mascot in the bar: character art drawn on canvas by Mascot.js; this file only places the canvases.
    'src/shared/styles/mascot.css',
    'src/shared/styles/navigation.css',
    'src/shared/styles/overflow-fixes.css',
    'src/shared/styles/poster-fixes.css',
];

// Seasonal decoration is a bounded exception owned by SeasonalThemeService:
// its only chromatic value is the pumpkin ember, scoped to `.season-*`.
const seasonalFiles = [
    'src/shared/styles/seasonal.css',
    'src/shared/styles/seasonal-newyear.css',
];

const seasonalEmberHex = new Set(['#ff8a2a', '#d9620f']);

const neutralHex = new Set([
    '#000000', '#09090b', '#111111', '#111113', '#121214', '#18181b',
    '#27272a', '#3f3f46', '#49494b', '#52525b', '#666666', '#71717a',
    '#66666e', '#838080', '#85858e', '#a1a1aa', '#d4d4d8', '#e4e4e7', '#f4f4f5', '#fafafa',
    '#ffffff',
    // Surfaces and lines of the solid monochrome theme (docs/design-system.md, "Surfaces").
    '#141417', '#1c1c20', '#232328', '#27272c', '#3a3a41', '#4a4a52',
    '#f0f0f2', '#e6e6ea', '#dcdce0', '#c4c4ca', '#8f8f98',
]);

const documentedExceptions = new Set([
    '#28a745', '#ffc107', '#dc3545', '#17a2b8',
    '#ef4444', '#dc2626', '#f43f5e', '#f5c518',
    // Kinopoisk's orange: the badge fill and plain text on the dark theme.
    '#ff5500', '#ff6b00',
    // IMDb and Kinopoisk text on light surfaces, where the brand colours fall
    // below 3:1 (docs/design-system.md).
    '#7e5400', '#a03b02',
    // Danger as text and outlines, dark and light theme.
    '#f87171', '#b42318',
    // "Done" and "needs attention" as text (the dark warning is --warning itself).
    '#4ade80', '#166534', '#92400e',
]);

const forbiddenDecorativeColors = [
    '#fbbf24', '#f59e0b', '#d97706', '#b45309',
    '#67e8f9', '#cffafe', '#22d3ee',
    '#6366f1', '#4f46e5', '#a78bfa', '#c4b5fd',
    '#60a5fa', '#3b82f6', '#38bdf8', '#0284c7',
    '#e94560', '#10b981', '#34d399', '#fb7185',
];

function read(file) {
    return fs.readFileSync(file, 'utf8');
}

function extractHexes(css) {
    return [...css.matchAll(/#[0-9a-f]{3,8}\b/gi)].map((match) => match[0].toLowerCase());
}

function assertOnlyApprovedHexes(file, allowExceptions, own = []) {
    const unknown = [...new Set(extractHexes(read(file)))].filter((hex) => {
        return !neutralHex.has(hex) && !own.includes(hex) && !(allowExceptions && documentedExceptions.has(hex));
    });
    assert.deepStrictEqual(unknown, [], `${file} contains unapproved colors: ${unknown.join(', ')}`);
}

for (const file of Object.values(files)) {
    assert.ok(fs.existsSync(file), `Missing visual contract file: ${file}`);
}

for (const file of Object.values(migrationGuardFiles)) {
    assert.ok(fs.existsSync(file), `Missing migration guard file: ${file}`);
}

for (const file of exceptionScopedFiles) {
    assert.ok(fs.existsSync(file), `Missing classified exception stylesheet: ${file}`);
}

for (const file of seasonalFiles) {
    assert.ok(fs.existsSync(file), `Missing seasonal stylesheet: ${file}`);
}

const cssFilesInSource = fs.readdirSync('src', { recursive: true })
    .filter((file) => file.endsWith('.css'))
    .map((file) => `src/${file.replaceAll('\\', '/')}`)
    .sort();
const classifiedCssFiles = [
    ...Object.values(files),
    ...Object.values(migrationGuardFiles),
    ...exceptionScopedFiles,
    ...seasonalFiles,
].sort();
assert.deepStrictEqual(classifiedCssFiles, cssFilesInSource, 'Every stylesheet must be classified by the visual contract');

// IMDb as text on the dark theme, only as the token --ui-source-imdb-text.
assertOnlyApprovedHexes(files.tokens, true, ['#fbbf24']);
assert.deepStrictEqual(read(files.tokens).split('\n').filter(line => line.includes('#fbbf24')).map(line => line.trim().split(':')[0]), ['--ui-source-imdb-text']);
assertOnlyApprovedHexes(files.theme, false);
assertOnlyApprovedHexes(files.common, true);
assertOnlyApprovedHexes(files.components, true);
assertOnlyApprovedHexes(files.filterControls, true);
// Awards take every colour from the semantic tokens: a win differs by word, icon and weight.
assertOnlyApprovedHexes(files.awards, false);
assert.doesNotMatch(read(files.awards), /rgba?\(/i, 'awards.css uses tokens, not literal colours');
// Salvo's page chrome is token-only; the game's colours stay inside its WebGL scene.
assertOnlyApprovedHexes(files.zalp, false);
assert.doesNotMatch(read(files.zalp), /rgba?\(/i, 'zalp.css uses tokens, not literal colours');
assertOnlyApprovedHexes(files.home, true);
assertOnlyApprovedHexes(files.catalog, false);
// The Downloads page takes every colour from the semantic tokens.
assertOnlyApprovedHexes(files.downloads, false);
assertOnlyApprovedHexes(files.news, false);
for (const [name, file] of Object.entries(files)) {
    if (name.startsWith('yearReview')) assertOnlyApprovedHexes(file, false);
}

const theme = read(files.theme);
assert.match(theme, /--theme-accent:\s*#f4f4f5;/);
assert.match(theme, /--theme-accent-hover:\s*#d4d4d8;/);
assert.match(theme, /\.light-theme\s*\{[\s\S]*?--theme-accent:\s*#18181b;/);
assert.match(theme, /\.light-theme\s*\{[\s\S]*?--theme-accent-hover:\s*#3f3f46;/);

// Surfaces are solid: a card never lets the page or a picture through.
for (const name of ['--theme-bg-primary', '--theme-bg-secondary', '--theme-bg-tertiary', '--theme-bg-strong', '--theme-bg-card']) {
    const values = [...theme.matchAll(new RegExp(`${name}:\\s*([^;]+);`, 'g'))].map(match => match[1].trim());
    assert.strictEqual(values.length, 2, `${name} has a dark and a light value`);
    for (const value of values) assert.match(value, /^#[0-9a-f]{6}$/i, `${name} must be opaque, got ${value}`);
}

// The primary button is one solid inverse fill, without a gradient or a glow.
const tokens = read(files.tokens);
assert.match(tokens, /--ui-button-primary-bg:\s*var\(--ui-color-inverse\);/);
assert.doesNotMatch(tokens, /--ui-button[^;]*gradient/, 'buttons have no gradient');

// Fonts come from the extension: one file, linked on every page that has common.css.
const FONT_LINK = /<link rel="stylesheet" href="(?:\.\.\/)+shared\/styles\/fonts\.css">\s*<link rel="stylesheet" href="(?:\.\.\/)+shared\/styles\/common\.css">/;
const htmlPages = fs.readdirSync('src', { recursive: true })
    .map((file) => `src/${String(file).replaceAll('\\', '/')}`)
    .filter((file) => file.endsWith('.html'));
for (const page of htmlPages) {
    const html = read(page);
    assert.doesNotMatch(html, /fonts\.(?:googleapis|gstatic)\.com/, `${page} loads fonts from the network`);
    if (/styles\/common\.css/.test(html)) assert.match(html, FONT_LINK, `${page} links fonts.css right before common.css`);
}
for (const file of cssFilesInSource) {
    const source = read(file).replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(source, /\bOutfit\b|fonts\.googleapis/, `${file} uses the retired Outfit face or a network font`);
}
for (const [, src] of read(files.fonts).matchAll(/url\('\.\.\/([^']+)'\)/g)) {
    assert.ok(fs.existsSync(`src/shared/${src}`), `fonts.css points to a missing file: ${src}`);
}

const catalog = read(files.catalog);
assert.doesNotMatch(catalog, /--catalog-[\w-]+\s*:/, 'the catalogue has no palette of its own');
assert.match(read('src/pages/catalog/catalog.html'), /<nav class="tabs"/, 'the catalogue uses the shared tabs');

// Parts that several pages had copies of before they moved to components.css.
for (const selector of ['.sr-only', '.toggle-switch', '.toggle-slider', 'input[type="range"].range', '.sidebar-link', '.option-tile',
    '.tag--success', '.tag--warning', '.tag--outline', '.tag--live', '.banner--warning .banner__icon', '.sort-control--sm .sort-control__trigger']) {
    assert.ok(read(files.components).includes(`\n${selector} {`), `components.css must define ${selector}`);
}
for (const file of ['src/pages/settings/settings.css', 'src/shared/styles/admin.css', 'src/shared/styles/popup.css',
    'src/pages/bookmarks/bookmarks.css', 'src/pages/downloads/downloads.css', 'src/pages/movie-details/movie-details.css',
    'src/pages/home/home.css', 'src/pages/random/random.css', 'src/shared/styles/search.css']) {
    const css = read(file);
    assert.doesNotMatch(css, /visually-hidden|\.toggle-slider|\.sr-only\s*\{|\.tag--|\.menu-item svg/, `${file} keeps a private copy of a shared part`);
}
// A tile is a button with aria-checked or a label around a native radio; both look the same.
assert.ok(read(files.components).includes('\n.option-tile:is([aria-checked="true"], :has(> input:checked)) {'), 'a tile with a checked radio is drawn as chosen');
// A pressed chip is inverse with the weight of three classes; an excluded one has to match it.
assert.ok(read(files.components).includes('\n.chip.chip--exclude[aria-pressed="true"],'), 'an excluded chip stays outlined when it is pressed');
// These names once set a 60×90 poster and a column on every page.
assert.doesNotMatch(read(files.components), /\.movie-(?:poster|info|title)\b/, 'movie rows are styled by the page that has them');
assert.doesNotMatch(catalog, /103,\s*232,\s*249|#67e8f9|#cffafe/i);

const home = read(files.home);
assert.doesNotMatch(home, /#fbbf24|#f59e0b|#d97706|#b45309/i);
assert.doesNotMatch(home, /var\(--theme-accent,\s*#fbbf24\)/i);

const components = read(files.components);
assert.match(components, /\.btn-accent\s*\{[\s\S]*?background:\s*var\(--ui-color-interactive\);/);
assert.match(components, /\.btn-secondary\s*\{[\s\S]*?background:\s*var\(--ui-color-surface\);/);
assert.match(components, /\.dropdown-option\.selected\s*\{[\s\S]*?background:\s*var\(--theme-active-bg\);/);

const common = read(files.common);
assert.match(common, /\*:focus-visible\s*\{[\s\S]*?outline:\s*2px solid var\(--ui-color-interactive\);/);

const migrationGuards = {
    admin: ['#6366f1', '#4f46e5', '#818cf8', '#3b82f6', '#c084fc', '#22d3ee', '#a78bfa', '#c4b5fd'],
    movieCard: ['#0056b3', '#bbff00'],
    player: ['#e50914', '#93c5fa', '#2563eb', '#4f46e5', '#6366f1'],
    profile: ['#8b5cf6', '#c4b5fd', '#a78bfa', '#f59e0b'],
    ratings: ['#fbbf24'],
    search: ['#ffd700', '#eab308'],
    random: ['#34d399', '#059669', '#fb7185', '#e11d48'],
    popup: ['#22c55e', '#fbbf24'],
    reportWidget: ['#ff4757', '#ff6b81', '#22d3ee'],
    movieDetails: ['#6366f1', '#4f46e5', '#818cf8', '#3b82f6', '#60a5fa', '#c084fc', '#a5b4fc', '#86efac', '#9333ea', '#a855f7', '#93c5fd', '#6ee7b7', '#2aabee'],
    personDetails: ['#6366f1'],
    // The old trailer cards' red play hover and green «Официальный» badge.
    movieDetailsMedia: ['#e50914', '#10b981'],
};

for (const [name, colors] of Object.entries(migrationGuards)) {
    const source = read(migrationGuardFiles[name]).toLowerCase();
    for (const color of colors) {
        assert.ok(!source.includes(color), `${migrationGuardFiles[name]} regressed with ${color}`);
    }
}

const admin = read(migrationGuardFiles.admin);
assert.doesNotMatch(admin, /rgba\(\s*(?:34\s*,\s*211\s*,\s*238|167\s*,\s*139\s*,\s*250|192\s*,\s*132\s*,\s*252|124\s*,\s*58\s*,\s*237)/i);

const movieCard = read(migrationGuardFiles.movieCard);
assert.doesNotMatch(movieCard, /rgba\(\s*(?:147\s*,\s*51\s*,\s*234|192\s*,\s*132\s*,\s*252)/i);

// Retired indigo palette must not return in rgba() form either (hex guards miss it).
const retiredIndigoRgba = /rgba\(\s*(?:99\s*,\s*102\s*,\s*241|79\s*,\s*70\s*,\s*229)/i;
for (const file of [migrationGuardFiles.player, migrationGuardFiles.movieDetails]) {
    assert.doesNotMatch(read(file), retiredIndigoRgba, `${file} regressed with the retired indigo palette`);
}

assert.doesNotMatch(read(migrationGuardFiles.movieDetailsMedia), /rgba\(\s*(?:229\s*,\s*9\s*,\s*20|16\s*,\s*185\s*,\s*129)/i,
    'media-block.css stays monochrome');

const movieDetails = read(migrationGuardFiles.movieDetails);
const settingsStyles = read('src/pages/settings/settings.css');
const settingsScript = read('src/pages/settings/settings.js');
assert.doesNotMatch(movieDetails, /rgba\(\s*(?:59\s*,\s*130\s*,\s*246|168\s*,\s*85\s*,\s*247|42\s*,\s*171\s*,\s*238)/i);
assert.match(movieDetails, /\.tab-btn\.disabled\s*\{[\s\S]*?color:\s*var\(--theme-text-muted\);[\s\S]*?opacity:\s*1;/);
assert.match(movieDetails, /\.torrent-playback-status__metrics\s*\{[\s\S]*?flex-wrap:\s*wrap;/);
assert.match(movieDetails, /\.torrent-playback-status__download-fill[\s\S]*?\{[\s\S]*?transition:\s*width var\(--motion-duration-slow\) var\(--motion-ease-out\);/);
assert.match(movieDetails, /\.torrent-playback-status\[data-state="error"\]/);
assert.match(movieDetails, /\.torrent-playback-status\[hidden\][\s\S]*?display:\s*none !important;/);
assert.match(movieDetails, /\.torrent-source-panel\s*\{[\s\S]*?contain:\s*size;/);
assert.match(movieDetails, /\.torrent-source-empty\s*\{/);
assert.match(movieDetails, /\.torrent-playback-status__actions\s*\{/);
assert.match(movieDetails, /var\(--ui-color-interactive\)/);
assert.match(settingsScript, /saveBtn\.classList\.toggle\('is-dirty', isDirty\)/);
// Decision 11: unsaved changes show a dot on the regular inverse primary button, not a green fill.
assert.match(settingsStyles, /\.settings-actions-footer \.btn-primary\.is-dirty::before\s*\{[\s\S]*?background:\s*currentColor/);
assert.match(read(files.components), /\.sr-only\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?clip-path:\s*inset\(50%\);/, 'assistive labels must not affect layout');

for (const file of [files.components, migrationGuardFiles.popup, migrationGuardFiles.player, migrationGuardFiles.search]) {
    assert.doesNotMatch(read(file), /--popover-(?:bg|border|radius|shadow|backdrop)\s*:/i, `${file} redefines a legacy generic popover token`);
}

assert.match(read(files.components), /--popover-surface-bg\s*:/);

function contrastRatio(foreground, background) {
    const luminance = (hex) => {
        const channels = hex.slice(1).match(/.{2}/g).map((part) => Number.parseInt(part, 16) / 255);
        const linear = channels.map((channel) => channel <= 0.03928
            ? channel / 12.92
            : ((channel + 0.055) / 1.055) ** 2.4);
        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    };
    const [first, second] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
    return (first + 0.05) / (second + 0.05);
}

assert.ok(contrastRatio('#85858e', '#09090b') >= 4.5, 'Dark subtle text must meet 4.5:1 contrast');
assert.ok(contrastRatio('#66666e', '#f4f4f5') >= 4.5, 'Light subtle text must meet 4.5:1 contrast');
assert.ok(contrastRatio('#a1a1aa', '#09090b') >= 4.5, 'Dark secondary text must meet 4.5:1 contrast');
assert.ok(contrastRatio('#52525b', '#f4f4f5') >= 4.5, 'Light secondary text must meet 4.5:1 contrast');

assert.match(admin, /\.report-url\s*\{[\s\S]*?color:\s*var\(--theme-text-secondary,\s*var\(--text-secondary\)\);/);
assert.doesNotMatch(admin, /\.report-url\s*\{[\s\S]*?--accent-light/);
assert.match(admin, /\.btn-resolve\s*\{[\s\S]*?background:\s*var\(--theme-text-primary\);[\s\S]*?color:\s*var\(--theme-bg-primary\);/);
assert.match(admin, /\.btn-resolve:disabled\s*\{[\s\S]*?color:\s*var\(--theme-text-muted\);[\s\S]*?opacity:\s*1;/);

for (const [name, file] of Object.entries(files)) {
    const source = read(file).toLowerCase();
    for (const color of forbiddenDecorativeColors) {
        if (name === 'components' && color === '#f43f5e' || name === 'tokens' && color === '#fbbf24') continue;
        assert.ok(!source.includes(color), `${file} contains forbidden decorative color ${color}`);
    }
}

// Every chromatic value in seasonal.css is a token on a season root; other
// rules may only use neutral hexes, grayscale rgb()/rgba() or var() tokens.
const seasonal = read(seasonalFiles[0]);
const seasonalRules = seasonal.replace(/\/\*[\s\S]*?\*\//g, '');
const seasonRootSelector = /^\.season-[a-z]+(?:\.light-theme)?$/;
for (const file of seasonalFiles) {
    const rules = read(file).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selector, body] of rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (seasonRootSelector.test(selector.trim())) continue;
        const chromaticHexes = extractHexes(body).filter((hex) => !neutralHex.has(hex));
        assert.deepStrictEqual(chromaticHexes, [], `Seasonal color outside a season root token in ${file}: ${selector.trim()}`);
        for (const [, channels] of body.matchAll(/rgba?\(\s*(\d+\s*,\s*\d+\s*,\s*\d+)/g)) {
            const [r, g, b] = channels.split(',').map((value) => Number(value.trim()));
            assert.ok(r === g && g === b, `Seasonal color outside a season root token in ${file}: ${selector.trim()} uses rgb(${channels})`);
        }
    }
    assert.doesNotMatch(rules, /\.(?:btn|dropdown|nav-link|nav-menu)[\w-]*(?![\w-])(?![^{]*season-banner)[^{]*\{/,
        `${file} must not restyle shared buttons, menus or navigation links`);
}
assert.match(read(seasonalFiles[1]), /@media \(prefers-reduced-motion: reduce\)/, 'The New Year season must honor reduced motion');
assert.match(read(files.common), /@import url\('\.\/seasonal-newyear\.css'\);/);
assert.match(seasonalRules, /\.season-halloween\s*\{[^}]*--season-ember:\s*#ff8a2a;/);
assert.match(seasonalRules, /\.season-halloween\.light-theme\s*\{[^}]*--season-ember:\s*#d9620f;/);
assert.doesNotMatch(seasonalRules, /\.(?:btn|dropdown|nav-link|nav-menu)[\w-]*(?![\w-])(?![^{]*season-banner)[^{]*\{/,
    'Seasonal decor must not restyle shared buttons, menus or navigation links');
assert.match(seasonal, /\.seasonal-decor\s*\{[\s\S]*?pointer-events:\s*none;/, 'Seasonal decor must never intercept input');
assert.match(seasonal, /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\.seasonal-decor__bats\s*\{\s*display:\s*none;/);
assert.match(read(files.common), /@import url\('\.\/seasonal\.css'\);/);
for (const file of cssFilesInSource.filter((item) => !seasonalFiles.includes(item))) {
    const source = read(file).toLowerCase();
    for (const color of seasonalEmberHex) {
        assert.ok(!source.includes(color), `${file} reuses the seasonal ember ${color} outside seasonal decor`);
    }
}

// Corners follow the role: controls are rounded squares (`--radius-md`, or `--radius-sm`
// when tiny), never circles.
const ROUND_RADIUS = /border-radius\s*:\s*(?:50%|var\(--radius-circle[^;]*\))\s*[;}]/;
const CONTROL_SELECTOR = /(?:close|btn|button|action|toggle|dismiss|remove|clear|trigger)(?![\w-]*(?:avatar|dot|spinner|icon|thumb|preview))/i;
for (const file of cssFilesInSource) {
    const source = read(file).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selector, body] of source.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
        const name = selector.trim().replace(/\s+/g, ' ');
        if (!ROUND_RADIUS.test(body) || !CONTROL_SELECTOR.test(name) || /::(?:before|after)|avatar|slider/i.test(name)) continue;
        assert.fail(`${file}: ${name} is a control with a circular radius; use var(--radius-md)`);
    }
}

// The shape of the product is a rounded square; the only circle is a user's avatar.
// Spinners turn, so they stay rings; game pieces and seasonal art draw their own objects.
const ROUND_AVATARS = {
    'src/pages/battleship/battleship.css': ['.bs-avatar'],
    'src/pages/chess/chess.css': ['.chess-avatar'],
    'src/pages/movie-details/movie-details.css': ['.user-rating-avatar'],
    'src/shared/styles/admin.css': ['.skeleton-avatar', '.user-avatar'],
    'src/shared/styles/cat-den.css': ['.cat-den__photo'],
    'src/shared/styles/components.css': ['.avatar'],
    'src/shared/styles/movie-card.css': ['.mc-rater-avatar', '.mc-user-avatar'],
    'src/shared/styles/navigation.css': ['.battleship-notice__avatar', '.nav-user-avatar', '.reaction-inbox__avatar'],
    'src/shared/styles/popup.css': ['.popup-page .avatar-btn', '.popup-page .rating-author-avatar', '.popup-page .user-avatar, .popup-page .avatar-fallback'],
    // The avatar, its preview and its crop frame.
    'src/shared/styles/profile.css': ['.cropper-selection', '.photo-preview', '.profile-photo'],
    'src/shared/styles/ratings.css': ['.movies-grid .mc-rater-avatar'],
    'src/shared/styles/year-review/stage.css': ['.yr-avatar']
};
const ROUND_OBJECTS = {
    'src/pages/battleship/battleship.css': ['.bs-cell.is-pending::after', '.bs-cell[data-mark="miss"]::after, .bs-cell[data-mark="clear"]::after', '.bs-radar', '.bs-radar span', '.bs-side--enemy .bs-board.is-interactive .bs-cell.is-target:hover::after'],
    'src/pages/chess/chess.css': ['.chess-flat__square.is-capture::after', '.chess-flat__square.is-target::after'],
    'src/pages/movie-details/movie-details.css': ['.movie-detail-ratings-container.is-refreshing::after'],
    'src/pages/random/random.css': ['#randomPanelMarathon .marathon-action-loading::before', '.roll-wheel', '.roll-wheel-center', '.roll-wheel-frame'],
    'src/shared/styles/common.css': ['.app-loader__indicator'],
    'src/shared/styles/components.css': ['.btn--pending::after'],
    'src/shared/styles/full-page-auth.css': ['.full-page-auth-spinner'],
    'src/shared/styles/player.css': ['.player-rating-prompt__btn.is-pending::after', '.player-rating-prompt[data-saving="true"] .player-rating-prompt__hint::before'],
    'src/shared/styles/report-widget.css': ['.report-spinner'],
    'src/shared/styles/seasonal-newyear.css': ['.ny-leader__sweep'],
    'src/shared/styles/seasonal.css': ['.season-banner__mark::before']
};
for (const file of cssFilesInSource) {
    const source = read(file).replace(/\/\*[\s\S]*?\*\//g, '');
    const allowed = new Set([...(ROUND_AVATARS[file] || []), ...(ROUND_OBJECTS[file] || [])]);
    for (const [, selector, body] of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!ROUND_RADIUS.test(`${body}}`)) continue;
        const name = selector.trim().replace(/\s+/g, ' ');
        assert.ok(allowed.has(name), `${file}: ${name} is a circle; only a user's avatar is one (docs/design-system.md, Corner radius)`);
    }
}
// One scrollbar for the whole extension (src/shared/styles/scrollbars.css). `thin` and
// `scrollbar-color` switch its rules off in Chrome and bring the system bar back.
const SCROLLBAR_FILE = 'src/shared/styles/scrollbars.css';
for (const file of cssFilesInSource.filter(item => item !== SCROLLBAR_FILE)) {
    const source = read(file).replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(source, /::-webkit-scrollbar/, `${file} styles a scrollbar; the only one is ${SCROLLBAR_FILE}`);
    assert.doesNotMatch(source, /scrollbar-color\s*:|scrollbar-width\s*:(?!\s*none\b)/, `${file} brings the system scrollbar back`);
}
assert.match(read(files.common), /@import url\('\.\/scrollbars\.css'\);/);
for (const page of ['src/pages/live/youtube-player.html', 'src/pages/update/update_instructions.html']) {
    assert.match(read(page), /styles\/scrollbars\.css/, `${page} has no common.css and links the scrollbar itself`);
}
// One set of cursor images (src/shared/styles/cursors.css). Everywhere else the plain
// cursors go through its variables, with the keyword kept as the fallback.
const CURSOR_FILE = 'src/shared/styles/cursors.css';
const cursorSources = [...cssFilesInSource, ...fs.readdirSync('src', { recursive: true })
    .map(item => `src/${String(item).replace(/\\/g, '/')}`)
    .filter(item => /\.(?:js|html)$/.test(item))];
const BARE_GRAB = /cursor\s*:\s*grab(?:bing)?\b|\.style\.cursor\s*=\s*['"]grab(?:bing)?['"]/;
for (const file of cursorSources.filter(item => item !== CURSOR_FILE)) {
    const source = read(file).replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(source, /cursor\s*:\s*(?:pointer|default|text)\b|\.style\.cursor\s*=\s*['"](?:pointer|default|text)['"]/,
        `${file} sets a system cursor; write var(--cursor-pointer, pointer) and the like (${CURSOR_FILE})`);
    assert.doesNotMatch(source, BARE_GRAB, `${file} sets a system grab cursor; write var(--cursor-grab, grab) or var(--cursor-grabbing, grabbing) (${CURSOR_FILE})`);
}
const CURSOR_NAMES = ['default', 'pointer', 'text', 'grab', 'grabbing'];
for (const name of CURSOR_NAMES) {
    assert.match(read(CURSOR_FILE), new RegExp(`--cursor-${name}: url\\("data:image/svg\\+xml,[^"]+"\\) \\d+ \\d+, ${name};`));
}
// The images cursors.css ships are CursorService's defaults (the first three are also checked in cursorService.test.cjs).
{
    const cursorService = require('../src/shared/services/CursorService.js');
    const css = read(CURSOR_FILE);
    const block = selector => css.split(selector)[1].split('}')[0];
    for (const [ink, selector] of [['dark', ':root,\n.dark-theme {'], ['light', '.light-theme {'], ['dark', '.native-player-wrapper {']]) {
        const expected = cursorService.variables(cursorService.DEFAULTS, ink);
        for (const name of ['grab', 'grabbing']) {
            assert.strictEqual(block(selector).match(new RegExp(`--cursor-${name}: (.+);`))[1], expected[name],
                `cursors.css --cursor-${name} under ${selector.replace(/\s+/g, ' ')} is not CursorService's default`);
        }
    }
}
assert.match(read(CURSOR_FILE), new RegExp(`@media \\(forced-colors: active\\), \\(prefers-contrast: more\\) \\{${CURSOR_NAMES.map(name => `[^@]*--cursor-${name}: ${name};`).join('')}`),
    'high-contrast modes get the system cursors back');
assert.match(read(files.common), /@import url\('\.\/cursors\.css'\);/);
for (const page of ['src/pages/live/youtube-player.html', 'src/pages/update/update_instructions.html']) {
    assert.match(read(page), /styles\/cursors\.css/, `${page} has no common.css and links the cursors itself`);
}
const scrollbarRules = source => [...source.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/((?:[^{}]*::-webkit-scrollbar[^{}]*))\{([^{}]*)\}/g)]
    .map(([, selector, body]) => `${selector.replace(/\.native-player-wrapper\s+/g, '')}{${body}}`.replace(/\s+/g, ''));
const cleanerSource = read('content-scripts/player-cleaner.js');
const cleanerStart = cleanerSource.indexOf('.native-player-wrapper ::-webkit-scrollbar {');
assert.ok(cleanerStart > 0);
const cleanerRules = scrollbarRules(cleanerSource.slice(cleanerStart, cleanerSource.indexOf('.player-subtitle-appearance__preview {', cleanerStart)));
assert.deepStrictEqual(cleanerRules, scrollbarRules(read(SCROLLBAR_FILE)), 'player controls in provider frames carry the same scrollbar');
assert.doesNotMatch(cleanerSource, /scrollbar-color\s*:|scrollbar-width\s*:\s*thin/);

// Surfaces are solid: only the player blurs what is behind its panels, and components.css
// passes the player's own value through .popover-surface. No file may join them.
const filesWithBlur = [files.components, 'src/shared/styles/player.css'];
for (const file of cssFilesInSource) {
    const blurs = /backdrop-filter\s*:(?!\s*none\b)/.test(read(file));
    assert.equal(blurs, filesWithBlur.includes(file), `${file}: surfaces are solid, without backdrop-filter`);
}
assert.deepStrictEqual([...read(files.components).matchAll(/backdrop-filter:\s*([^;]+);/g)].map(match => match[1]),
    ['var(--popover-surface-backdrop)', 'var(--popover-surface-backdrop)']);

// Type scale: 11px is the sign of a rating's source, 18px is off the scale. The player, games
// and seasonal art keep their own.
const OWN_TYPE = /player\.css|seasonal|year-review|zalp\.css/;
const SOURCE_SIGNS = { [files.components]: 1, 'src/shared/styles/movie-card.css': 1 };
for (const file of cssFilesInSource.filter(item => item !== files.common && !OWN_TYPE.test(item))) {
    const source = read(file);
    assert.equal((source.match(/var\(--font-size-[23]xs\b/g) || []).length, SOURCE_SIGNS[file] || 0, `${file}: text starts at 12px (--font-size-xs)`);
    assert.doesNotMatch(source, /var\(--font-size-lg\b/, `${file}: 18px is not on the type scale`);
}

// Pages change at the documented steps (docs/design-system.md, "Breakpoints"); a split where
// content stops fitting is written as a range, (width < 880px).
const STEPS = [360, 480, 640, 768, 900, 1024, 1280];
const OWN_STEPS = /popup|player\.css|seasonal/;
// The catalogue's filters go to two columns at the width its approved mockup sets.
const EXTRA_STEPS = { 'src/pages/catalog/catalog.css': [1100] };
for (const file of cssFilesInSource.filter(item => !OWN_STEPS.test(item))) {
    for (const [, prelude] of read(file).matchAll(/@media([^{]*)\{/g)) {
        for (const [, side, width] of prelude.matchAll(/(min|max)-width:\s*([\d.]+)px/g)) {
            const near = side === 'min' ? Number(width) - 1 : Number(width) + 1;
            const steps = [...STEPS, ...(EXTRA_STEPS[file] || [])];
            assert.ok(steps.includes(Number(width)) || steps.includes(near), `${file}: @media ${side}-width ${width}px is not a documented step`);
        }
    }
}

// The ring of a focused control shows on a chosen option too, which is filled with its colour.
assert.match(read(files.components), /\.segmented--scroll > :is\([^{]*\):focus-visible \{\s*outline-color: var\(--ui-color-on-inverse\);/);

// The bar, its spare room under it and the page column are the same numbers everywhere.
assert.match(read(files.tokens), /--nav-height:\s*56px;[\s\S]*--page-width:\s*1280px;/);
assert.match(read(files.common), /padding-top:\s*var\(--nav-height/);
assert.match(read('src/shared/styles/navigation.css'), /\.nav-container \{[^}]*max-width:\s*var\(--page-width\)/);
assert.match(read(files.components), /\.page-shell \{[^}]*max-width:\s*var\(--page-width\)/);

console.log('Visual design contract tests passed');
