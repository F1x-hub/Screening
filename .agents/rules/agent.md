# AGENT.md — Movie Rating Extension
> Subsystem reference, split by subsystem: who owns what, what must stay true and the traps the
> code does not make obvious. This file holds the project layout, the cross-cutting rules and the
> index of the subsystem files beside it; read this file and then only the files for what you
> change. The working procedure, the commands and the changelog policy live in the root
> `AGENTS.md`. Keep each entry to a few lines; when a change makes one wrong, correct it in
> place. History belongs in `CHANGELOG.md`, and walkthroughs of the code belong nowhere: the code
> is the reference for how things work. Deployment claims can be stale; verify them.

## Project

Chrome extension (Manifest V3, vanilla JS, no framework or transpiler) for rating, tracking and
watching films and series. It uses Firebase (Auth, Firestore, Storage, Cloud Functions, Secret
Manager, an isolated staging RTDB for watch rooms; project `movielistdb-13208`), Kinopoisk, TMDB,
IMDb and provider players, plus the Windows update hub (Extension Hub, built in
`F1x-hub/ExtensionHub`, not here) and an optional local MediaPlayer service.

- `src/background/` service worker and DNR rule files; `src/offscreen/` offscreen documents;
  `src/pages/<page>/` full-tab pages; `src/popup/`; `src/shared/` components, services, styles,
  games, i18n and bundled data. `content-scripts/` run inside provider and site frames
  (`player-cleaner.js`, the bridges, `kinopoisk-search-scraper.js`, `hdrezka-session-bridge.js`);
  the extension adds no controls to external movie sites' own pages.
- `functions/` Cloud Functions; `rules/` Firestore, RTDB and Storage rules; `hub/` the lock and
  the client of the update hub, copies of a hub release written only by `npm run hub:sync`
  (`windows-updater-hub.md`); `libs/` vendored libraries (nothing loads from a CDN); `scripts/`
  build and content generators; `telegram-bot/`; `dist/` is generated.
- Messages: provider and site frames talk to the page that embeds them with `window.postMessage`;
  content scripts, pages and the popup talk to the service worker with `chrome.runtime` messages
  and `chrome.storage`.
- Paths in `manifest.json` are relative to the extension root. Keep the `copyfiles` paths in
  `package.json` in step when files move. Minification keeps `console` output.

## Cross-cutting rules

- **Bundled pages in `dist/`**: `scripts/bundle-pages.js` merges runs of adjacent classic
  `defer` scripts on the pages in its `PAGES` list; the unpacked extension in the repository
  root is not bundled. Inside one bundle a later file's `const`, `let` or `class` exists
  before it is declared, so `typeof X` throws instead of giving `'undefined'`: the build
  splits a run wherever an earlier file mentions a name a later file declares. A page whose
  scripts are not `defer` (Profile, Bookmarks, Settings, Random, the popup) gains nothing.
- **Server changes deploy separately**: Firestore, RTDB and Storage rules and Cloud Functions are
  not part of an extension build. A change there is not live until it is deployed on its own.
- **Credentials**: Kinopoisk, TMDB and DeepSeek keys live only in Secret Manager behind `kinopoiskProxy`,
  `tmdbProxy`, `identityAiJudge` and `providerKeysAdmin`; Firestore keeps only safe key metadata and audit records.
  Never put a provider credential in `src`, `manifest.json`, `dist`, storage, DOM attributes, logs
  or API responses. Client Kinopoisk API calls need a Firebase ID token and go through
  `kinopoiskProxy`; Kinopoisk HTML scraping is a separate browser-context path. Secret Manager
  may answer with project numbers: normalize provider-key resource names before access, disable,
  destroy or delete. Aggregate and legacy secrets stay as rollback bridges until an explicit
  retirement, and keys are revoked only through the server-side revoke path.
- **Logging**: never log credentials or tokens. Parser tracing goes through
  `BaseParserService.debugLog()` (`localStorage['movieExtension.debugParsers'] = '1'`); the trace
  families (`[SearchTrace]`, `[KPCardTrace]`, `[MovieRatingsTrace]`, `[RecommendationTrace]`, ...)
  log only behind their debug flags. Keep their stage timings when changing a flow, and add no
  unconditional `console.log` tracing.
- **Markup safety**: `Utils.escapeHtml` and `MovieCard.escapeHtml` escape quotes (the
  `textContent` trick does not). Untrusted image URLs go through `MovieCard.safeImageUrl()`;
  image fallbacks use `MovieCard.bindImageFallbacks()` because the extension CSP blocks inline
  `onerror`. Helpers such as `formatCrewCategory` already escape their output: do not escape it
  again.
- **Kinopoisk IDs**: resolve them with `Utils.extractKinopoiskId(item)`. Firestore documents often
  have composite IDs such as `${userId}_${movieId}`, and a raw `item.id` in a link or API call
  breaks Movie Details with HTTP 400.
- **Shared helpers**: pages that load `Utils.js` use `Utils.selectRussianPlural`,
  `Utils.formatCompactNumber` (never a hand-built "k"/"M"), `Utils.readTtlCache` /
  `Utils.writeTtlCache` and `Utils.escapeHtml` rather than local copies. Modules that run without
  `Utils.js` (`MovieCard`, `HomeRenderer`, `CalendarView`, games) keep their own quote-safe escaper
  and plural rule. `chrome.storage` readers return `result[key] ?? null` so a stored `0`, `''` or
  `false` survives.
- **Async UI**: anything that writes page state or DOM after an `await` first checks the
  generation, request ID or selection version it started with; stale results are dropped, never
  merged.
- **Auth**: wait for `FirebaseManager.waitForAuthReady(timeout)` before rendering personal or guest
  states; an unresolved auth state is not a guest session.
- **Drag to scroll**: `src/shared/services/DragScrollService.js` (right after `CursorService.js`
  on every page; `tests/dragScroll.test.cjs` checks that) drags any `overflow: auto/scroll`
  container but the page itself with the mouse, then swallows the click that ends the drag and
  cancels native image/link `dragstart` inside containers. Snapping is off during a drag;
  turning it back on makes Chrome jump to a snap point at once, so the release first eases
  (`scrollTo` smooth) to the snap point it computes from layout offsets, not
  `getBoundingClientRect` (a pressed card's transform moves that), and restores snapping on
  `scrollend`. A surface with its own drag keeps it
  via `data-drag-scroll="off"`, `preventDefault()` on pointerdown/mousedown, or a grab, move or
  resize cursor; fields, canvases, frames, media and `draggable="true"` are skipped.
- **One entry per page**: a page painted from a cache is filled from the server a moment later, and
  that must not look like a second load. `createPageStateManager().showContent()` animates only after
  a loader or an error; blocks that usually come back equal go through `setMarkup()`
  (`shared/utils/setMarkup.js`); Movie Details restores the tab and scroll and ends entry animations
  on a same-film render. Test: `tests/pageEntryOnce.test.cjs`.
- **Errors**: pages pass structured errors to `errorDialog` through
  `Utils.createPageStateManager`; codes and localized presentation live in `src/shared/errors/`,
  with technical causes behind an explicit details disclosure.
- **Storage**: `manifest.json` already has `unlimitedStorage`; on a storage failure inspect the
  real API error before touching permissions. Keep caches bounded; no large base64 records.
- **Naming**: camelCase JS files (`FavoriteService.js`), kebab-case HTML, CSS and folders
  (`movie-details`). Domain logic lives in `src/shared/services/`.

## Subsystem files

Paths are relative to `.agents/rules/`. A new entry goes in the file of its subsystem; a file
that grows past about 20 KB is split and its parts listed here.

| File | Covers |
|---|---|
| `visual-design.md` | Neutral palette, tokens, theme parity, owners of shared components |
| `firestore-data.md` | Ratings and the `movies` projection, the Ratings page, other collections, News data |
| `identity-caches.md` | TMDB and Kinopoisk ID mapping, `MediaAggregatorService` DTOs, cache healing |
| `providers-quotas.md` | Kinopoisk API and search, TMDB, IMDb, The Numbers and the other providers; quota breakers |
| `card-ratings.md` | Ratings shown on film cards |
| `player/selection-progress.md` | `PlaybackController`, explicit selections, `ProgressService`, auto-next |
| `player/provider-frames.md` | Provider iframes, `player-cleaner.js`, bridges |
| `player/skip-marks.md` | Openings, credits and the scenes after them: databases, the search in the picture, the skip button, the rating card |
| `player/sources-lifecycle.md` | Parsers, provider requests, source start, stalls and teardown |
| `player/hls-native-video.md` | HLS playback and the native `<video>` path |
| `player/ambient-light.md` | The ambient light effect around the player |
| `player/torrents-mediaplayer.md` | Torrents, downloads, MediaPlayer service |
| `pages/movie-details.md` | The film page |
| `pages/home-catalogue.md` | Home and the Catalogue |
| `pages/search.md` | Search |
| `pages/person-details.md` | The person page |
| `pages/news.md` | The «Новости» page (its data is in `firestore-data.md`) |
| `pages/bookmarks.md` | Bookmarks |
| `pages/calendar.md` | Calendar |
| `pages/studio.md` | Studio pages |
| `pages/popup-profile.md` | The popup, `RatingsCacheService`, report documents, Profile |
| `pages/year-review.md` | «Сеанс года» |
| `pages/admin-settings.md` | The admin panel and Settings |
| `pages/random.md` | Random pool, filters, modes, marathon history |
| `pages/whats-new-themes.md` | What's new entries and `ThemeService` |
| `pages/achievements.md` | Achievement ranks, recompute, badges, avatar and rank frames, cat trail and den |
| `live-watch-rooms.md` | The live channel (`CinemaChannelService`) and staging watch rooms |
| `games.md` | The built-in games |
| `windows-updater-hub.md` | Extension Hub: the one version rule, `hub/`, release packaging, the shared client and `HubUpdates.js` |
| `open-issues.md` | Known open issues |
