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
  (`player-cleaner.js`, the bridges, `kinopoisk-search-scraper.js`);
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
  scripts are not `defer` (Bookmarks, Settings, Random, the popup) gains nothing.
- **Server changes deploy separately**: Firestore, RTDB and Storage rules and Cloud Functions are
  not part of an extension build. A change there is not live until it is deployed on its own.
- **Credentials**: Kinopoisk, TMDB and DeepSeek keys live only in Secret Manager behind `kinopoiskProxy`,
  `tmdbProxy`, `identityAiJudge`, `collectNewsFeeds`,
  `recordBoxOfficeHistory` and `providerKeysAdmin`; Firestore keeps only safe key metadata and audit records.
  Never put a provider credential in `src`, `manifest.json`, `dist`, storage, DOM attributes, logs
  or API responses. Client Kinopoisk API calls need a Firebase ID token and go through
  `kinopoiskProxy`; Kinopoisk HTML scraping is a separate browser-context path. Secret Manager
  may answer with project numbers: normalize provider-key resource names before access,
  destroy or delete. Aggregate and legacy secrets stay as rollback bridges until an explicit
  retirement, and keys are revoked only through the server-side revoke path. A revoked key keeps its
  `systemApiKeys` record with the status `revoked`, hidden from the list: with no records at all
  the TMDB proxy goes back to the legacy secret.
- **Logging**: never log credentials or tokens. Parser tracing goes through
  `BaseParserService.debugLog()` (`localStorage['movieExtension.debugParsers'] = '1'`); the trace
  families (`[KinopoiskSearchTrace]`, `[KPCardTrace]`, `[MovieRatingsTrace]`, ...)
  log only behind their debug flags. Keep their stage timings when changing a flow, and add no
  unconditional `console.log` tracing.
- **Markup safety**: `Utils.escapeHtml` and `MovieCard.escapeHtml` escape quotes (the
  `textContent` trick does not). Untrusted image URLs go through `MovieCard.safeImageUrl()`;
  image fallbacks use `MovieCard.bindImageFallbacks()` because the extension CSP blocks inline
  `onerror`. Helpers such as `formatCrewCategory` already escape their output: do not escape it
  again.
- **Texts**: a text of the interface is a key of `src/shared/i18n/locales.js` in both languages. The
  markup's own copy is the Russian one, word for word (`tests/pageTexts.test.mjs`): it is on screen
  until `I18n.js` runs, which translates the page as soon as it is imported. A page calls
  `translatePage()` once more after `init` and the bar translates only itself
  (`translatePage(root)`), so a script that puts a text of its own into a `data-i18n` element
  changes the key too (`element.dataset.i18n`). `[title,aria-label]key` writes attributes instead of
  the content. An ellipsis is «…», and a field's hint has none.
- **Titles of films**: `Utils.filmTitles(film)` gives the `title` in the language of the interface and
  the `other` name for the line under it, whatever the film came as (a document, a card, a bookmark, a
  credit). No page chooses between `name` and `alternativeName` itself. Film data are kept once, Russian
  first, for both languages; a TMDB list drawn as it comes asks in the interface's language and takes
  the Russian name for `searchTitle` (`TMDBService._discover`), by which Kinopoisk is searched.
- **Numbers, dates and genres in a text**: `i18n.plural(key, count, compact)` takes the form of a word
  from `key.{one,few,many,other}`; `i18n.formatDate` and `i18n.formatRelativeTime` write a day and an
  age (no `toLocaleDateString` on a page: a day without a time slips west of Greenwich);
  `Utils.formatDecimal` a fraction; `Utils.formatMoney` a sum with its currency (`short`: «$714,1 млн»);
  `Utils.genreName(s)` and `Utils.formatGenres` a genre; `i18n.countryName` a country by its code. Films keep
  Kinopoisk's own genre names, and those are what filters and statistics compare; numbers of TMDB
  become them through `TMDBService.genreNames`.
- **Kinopoisk IDs**: resolve them with `Utils.extractKinopoiskId(item)`. Firestore documents often
  have composite IDs such as `${userId}_${movieId}`, and a raw `item.id` in a link or API call
  breaks Movie Details with HTTP 400.
- **Shared helpers**: pages that load `Utils.js` use `Utils.selectRussianPlural`,
  `Utils.formatCompactNumber` (never a hand-built "k"/"M"), `Utils.readTtlCache` /
  `Utils.writeTtlCache` and `Utils.escapeHtml` rather than local copies. `HomeRenderer`,
  `CalendarView` and the games keep their own quote-safe escaper and plural rule. `chrome.storage`
  readers return `result[key] ?? null` so a stored `0`, `''` or `false` survives.
- **Async UI**: anything that writes page state or DOM after an `await` first checks the
  generation, request ID or selection version it started with; stale results are dropped, never
  merged.
- **Drag to scroll**: `src/shared/services/DragScrollService.js` (right after `CursorService.js`
  on every page; `tests/dragScroll.test.cjs` checks that) drags any `overflow: auto/scroll`
  container but the page itself with the mouse, then swallows the click that ends the drag and
  cancels native image/link `dragstart` inside containers, except along an axis none of them scrolls
  (a card pulled out of its row can be dropped on the mascot). Snapping is off during a drag;
  turning it back on makes Chrome jump to a snap point at once, so the release first eases
  (`scrollTo` smooth) to the snap point it computes from layout offsets, not
  `getBoundingClientRect` (a pressed card's transform moves that), and restores snapping on
  `scrollend`. A surface with its own drag keeps it
  via `data-drag-scroll="off"`, `preventDefault()` on pointerdown/mousedown, or a grab, move or
  resize cursor; fields, canvases, frames, media and `draggable="true"` are skipped. A pressed tab
  that the edge of its row cuts is brought into view by the same file.
- **Presses, windows, menus, notices** have one owner each, described in `docs/design-system.md`
  («Motion»): `PressService.js` (right after `DragScrollService.js` on every page; no `:active`
  transforms), native `<dialog class="modal" closedby="any">`, the shared rules of
  `components.css`, `Utils.showToast` with «Отменить». Whatever a press changes is on the screen
  before the database has it; a failed write puts the old state back and says so.
- **«Сообщить об ошибке»** opens only through `window.navigation.openReport(review?)`, which loads
  `ReportDialog.js` at the first opening. Guests may send too. The keys of a report and the limits of
  its text and picture are fixed in `rules/firestore.rules` and `rules/storage.rules`.
- **One entry per page**: a page painted from a cache is filled from the server a moment later, and
  that must not look like a second load. `createPageStateManager().showContent()` animates only after
  a loader or an error; blocks that usually come back equal go through `setMarkup()`
  (`shared/utils/setMarkup.js`); Movie Details restores the tab and scroll and ends entry animations
  on a same-film render. Test: `tests/pageEntryOnce.test.cjs`.
- **Repaint**: a list or a panel drawn again while the user looks at it goes through
  `repaint(container, html)` (`shared/utils/repaint.js`), which changes only the differences, so
  focus, hover, typed text, scroll and loaded pictures stay. What can move, come or go carries
  `data-key`, unique among its siblings; the rest is matched by tag and first class, so a class of a
  state is never the first one. A long list goes through `repaintRows(container, rows, atOnce)`: an
  unchanged row is not touched, so nothing else may change its DOM (`repaintRow(row, html)` draws
  one), and new rows beyond `atOnce` come after the next picture (`nextPicture()`). So does a list a
  timer refreshes (torrents, downloads): a press, the focus and the scroll must outlive every tick. The
  film page's method groups are classic scripts and take it as `this.repaintRows`. Dates and numbers
  of such rows are written by
  `intl(kind, locale, options)` (`shared/utils/intl.js`), which makes each `Intl` formatter once
  (film cards: `MovieCard.intl(kind, options)`).
  Test: `tests/repaint.test.mjs`.
- **Links**: what opens a film or a person is an `<a href>` (`Utils.filmUrl(film)`,
  `Utils.profileUrl(userId)`), so the middle button, Ctrl and «copy the address» work; never a click
  handler that sets `location`. A card's title link covers the card. A film found later gets its
  address through `MovieCard.setMovieId(card, id)`.
- **Back**: extension pages are not kept in the back/forward cache, so a list page describes its
  place with `Utils.keepPlace(describe)` and returns to it with `Utils.returnToPlace()`
  (`history.state.place`); input of the user before the return cancels the scroll. A list
  that draws the rows of the window first draws all of them while `Utils.isReturning`, so the return
  is one step; Ratings keeps its loaded list for it in `sessionStorage` (`ratings_left`). Any other
  `replaceState` passes `history.state` on. What replaces the content of a page (a collection, a
  tab with its own list) is a step of `history`.
- **Lists that open under a field or a button** close when the focus or a press leaves them
  (`Utils.closeOnLeave(container, close)`), not only by their button. New ones are `popover="auto"`.
- **Page states**: `Utils.createPageStateManager` puts one thing in the place of the content: the
  loader, the content, or a card. `showError(error)` takes any error; its words and its button
  (retry, back, home) come from `src/shared/errors/`, the technical cause sits behind a disclosure,
  and a retryable one runs again by itself when the internet returns.
  `showSignIn(key, onSignedIn, outline)` is the guest's card (`{key}.title`, `{key}.text`); a page
  without the manager draws the same `Utils.guestHtml(key, outline)` itself, and what means nothing
  to a guest (filters, tabs, settings of the page) is hidden. Content on screen is never replaced by an
  error: a list that was not refreshed or continued keeps its cards and gets
  `Utils.retryBanner(key, onRetry, kind)` beside it. Every button that repeats a failed load carries
  `data-retry`: `Utils.js` presses the visible ones when the internet returns.
- **Who is here**: `await firebaseManager.getVisitor()` is the user, or `null` for a guest; it
  throws `unavailable` when a saved sign-in was not restored in time. Never show the sign-in card
  for that error, and never take `getCurrentUser() === null` right after the start for a guest. A
  button pressed before the answer waits for it (`MovieCardActions.toggle`), it does not refuse.
- **Kept data first**: Firebase confirms a saved sign-in over the network, so a page that keeps a copy
  for the account draws it for `await firebaseManager.savedUserId()` at once, whatever its age, and
  `getVisitor()` decides after that: another account or a guest resets the page, no answer leaves the
  copy under a `Utils.retryBanner`. The account is part of every such key, nothing is written before
  `getVisitor()`, and the fresh data replaces the copy without emptying the page. A name and a photo
  for that moment come from `savedUser()`.
- **Nothing moves while a page loads**: a part that comes with the data holds its place from the first
  frame with `.holds-place` (unseen, its box kept), an empty `.page-header__sub` keeps its line, and a
  loader is as tall as what usually follows. No loading frame before the kept data was asked for, and
  what is on screen is refreshed in silence. `tests/e2e/specs/still-pages.spec.cjs` fails above 0.02.
- **Storage**: `manifest.json` already has `unlimitedStorage`; on a storage failure inspect the
  real API error before touching permissions. Keep caches bounded; no large base64 records. Never read
  the whole storage (`get(null)`): Chrome answers reads in turn, so an opening page waits behind it.
  Take the names (`getKeys()`) and then the records you need.
- **Naming**: camelCase JS files (`FavoriteService.js`), kebab-case HTML, CSS and folders
  (`movie-details`). Domain logic lives in `src/shared/services/`.

## Subsystem files

Paths are relative to `.agents/rules/`. A new entry goes in the file of its subsystem; a file
that grows past about 20 KB is split and its parts listed here.

| File | Covers |
|---|---|
| `visual-design.md` | Neutral palette, tokens, theme parity, owners of shared components |
| `firestore-data.md` | Ratings and the `movies` projection, other collections, News data |
| `identity-caches.md` | TMDB and Kinopoisk ID mapping, `MediaAggregatorService` DTOs, cache healing |
| `providers-quotas.md` | Kinopoisk API and search, TMDB, IMDb and the other providers; quota breakers |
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
| `pages/ratings.md` | Ratings («Оценённые») |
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
