# AGENT.md — Movie Rating Extension
> Subsystem reference: who owns what, what must stay true and the traps the code does not make
> obvious. The working procedure, the commands and the README changelog policy live in the root
> `AGENTS.md`. Keep each entry to a few lines; when a change makes one wrong, correct it in
> place. History belongs in the README changelog, and walkthroughs of the code belong nowhere:
> the code is the reference for how things work. Deployment claims can be stale; verify them.

## Project

Chrome extension (Manifest V3, vanilla JS, no framework or transpiler) for rating, tracking and
watching films and series. It uses Firebase (Auth, Firestore, Storage, Cloud Functions, Secret
Manager, an isolated staging RTDB for watch rooms; project `movielistdb-13208`), Kinopoisk, TMDB,
IMDb and provider players, plus a Windows updater and Hub (.NET 10) and an optional local
MediaPlayer service.

- `src/background/` service worker and DNR rule files; `src/offscreen/` offscreen documents;
  `src/pages/<page>/` full-tab pages; `src/popup/`; `src/shared/` components, services, styles,
  games, i18n and bundled data. `content-scripts/` run inside provider and site frames
  (`player-cleaner.js`, the bridges, `kinopoisk-search-scraper.js`, `hdrezka-session-bridge.js`);
  the extension adds no controls to external movie sites' own pages.
- `functions/` Cloud Functions; `rules/` Firestore, RTDB and Storage rules; `native-host/` updater
  and Hub; `libs/` vendored libraries (nothing loads from a CDN); `scripts/` build and content
  generators; `telegram-bot/`; `dist/` is generated.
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

## Visual design

`CONTEXT.md` defines the vocabulary and `docs/design-system.md` is the contract and the review
checklist; `npm run test:visual-design` enforces much of it.

- UI chrome is neutral grayscale (Yin-Yang / Obsidian-Zinc) in both themes. Colour belongs only to
  content (posters, photos, games), provider and brand marks and essential status, and status
  colour always comes with a non-colour cue: text, icon, shape, border style or pattern.
- `src/shared/styles/tokens.css` owns the semantic `--ui-*` roles and `theme.css` maps them per
  theme; legacy variables in `common.css` and page-local tokens are aliases only. New colour
  literals go only into the token layer or a documented exception, never into fallbacks, inline
  styles, SVG attributes or JS templates. New accent variables are normally rejected, and the
  existing cyan, indigo and purple declarations (catalogue, admin) are migration debt not to
  extend.
- Dark and light keep the same hierarchy, states and geometry. `--theme-text-muted` is `#85858e`
  in dark and `#66666e` in light to stay at 4.5:1; low opacity is never the only disabled cue.
- One owner per shared component, all in `src/shared/styles/components.css`: `.btn` and its
  variants, the modal shells, `.custom-dropdown` (only the Settings language list; list pages
  sort and filter with native selects enhanced by `SortControl`), `.menu-item`,
  `.tooltip-surface`, `.popover-surface` (owns `--popover-surface-*`; do not restore
  `--popover-bg`/`--popover-border`) and `.movie-actions-container`. Page styles add only scoped
  layout, placement, density or content variants. Loaders use the `app-loader` namespace from
  `common.css`. Every movie card is `src/shared/components/MovieCard.js`, which also owns its menu.
- Card menu quick actions (three status items, the «Избранное» heart and the collection items)
  on Search, Ratings and Bookmarks run through `src/shared/components/MovieCardActions.js`,
  loaded before the page script (after `MovieCard.js` where the page has it). One status per
  film: the shown one removes the bookmark, another switches it. The heart (`toggleFavorite`,
  `FavoriteService.setFavorite`) sits on top of the status and never changes it; on a film
  without a bookmark it creates «Просмотрено» with the heart. A MovieCard repaints at once
  (`setStatusButtons`, `setFavoriteButton`) and rolls back on a failed write. Pages pass only
  callbacks (film data, `getStatus`/`getFavorite`, `onStatusChange`/`onFavoriteChange`, a remove
  confirmation); keep no per-page copies. Bookmarks draws its own cards (no MovieCard), so there
  `paint` is a no-op and the page redraws from the callbacks. Movie Details has its own status
  buttons. Person Details draws the status items but nothing handles them yet.
- HTML entry points link `common.css` and `components.css` once, and no stylesheet re-imports
  them. Adding or moving a stylesheet means updating its classification in `test:visual-design`.
- **Search compatibility boundary**: `search.css` is still loaded by Ratings for its filters,
  search input and results. Add no consumers or selectors; remove the dependency only after
  runtime checks cover the page.
- **One rating dialog**: rating a film, on Movie Details and on Ratings, is
  `src/shared/components/RatingDialog.js` with `src/shared/styles/rating-dialog.css`. It builds
  its own markup (`#ratingModal`), keeps Escape, Tab and focus return, locks the choice until
  its fresh read answers and stays undismissable during a write; `RatingDialog.write()` is the
  one way a save becomes `updateRatingText` or `addOrUpdateRating`, and an untouched review is
  never sent. Pages give it the film, the franchise theme and icons, the read and the save; add
  no second rating dialog.
- **Navigation bar** (`Navigation.js`, `navigation.css`): `.nav-container` is a grid of logo |
  sections | `.nav-end` (right side) with `minmax(max-content, 1fr) auto minmax(max-content, 1fr)`,
  so the sections sit in the page's middle while the sides allow it. The bar shows «Случайный» and
  «Оценённые» (`[data-nav-section]`) and «Афиша» (`#navMoreItem`/`#navMoreBtn`, `navbar.afisha`),
  whose menu always lists the `[data-nav-afisha]` entries («Эфир», «Прокат», «Новости»; hidden in the bar
  above 768px, burger rows on phones). `fitSections()` adds the last sections to that menu while
  they do not fit between the 16px column gaps or would lie under the open search field (it holds
  the left column while the field is open), and marks «Афиша» when the open page is in it; the
  open page's links carry `aria-current="page"`. A new section is a `[data-nav-section]` or a
  `[data-nav-afisha]` entry. Right side: search | «Моё» (`.nav-group--mine`: `#navMineBtn` with
  `#navMineMenu`, the bookmarks, calendar and downloads rows, downloads shown only when MediaPlayer
  is set up) | radio and games (`.nav-group--play`) | the account, a line before each group; the
  play group hides itself through `:has()` on the inline `display: none` both are toggled with (on
  phones on the radio alone, as games move to the burger). Counts for «Моё» go through
  `setMineCount(page, count)`: by the row, plus one rounded-square dot on the button while a shown
  row has one (nothing feeds them yet). «Афиша» and «Моё» are `setupBarMenu` menus: in the bar,
  `inert` while closed, `aria-expanded`, no `aria-haspopup`, Escape and an outside click close
  them, Escape returns focus to their button. The radio is one button whose player opens in
  `#navRadioPanel` (station choice writes `animeRadioSource`, which the background turns into the
  stream); `showAnimeRadio` is read before the first paint, because it sits in the bar's flow, and
  followed live; Settings also shows and hides it by `#navigationLeft`. Below 640px the radio panel
  and the open search field are anchored to their buttons across the bar. Phones (768px and down)
  keep search, radio and the account in the bar and list sections, lists and games in the burger
  menu (`.nav-menu-mine` mirrors the downloads and games visibility). Pages can create Navigation
  twice (Home: the auto-init and the page's own): the bar's controls are bound once
  (`.nav-header[data-listeners-attached]`), and a toggle bound elsewhere needs the
  `dataset.listenerAttached` guard, or the second instance's click closes what the first opened
  (`tests/navigationBar.test.cjs`). Each menu closes on its own outside clicks and its own Escape;
  `closeAllDropdowns` is for opening one menu. Colours of sections, the account trigger and menu
  rows live only in `navigation.css`; `theme.css` must not set them for the light theme.
- Buttons centre icon and text with an explicit `inline-flex` or `grid` layout and line-height.
  The `M8 5v14l11-7z` Play path needs a 1.5px left and 0.5px up optical correction, only in the
  Play state and only in the control's owner. Controls use the rounded-square radius; circles are
  for avatars, dots and spinners. Fixed report controls keep a narrow-screen safe area and never
  cover alerts.
- Player geometry lives in `player.css`, not inline markup; `player-cleaner.js` adds only
  iframe-safe boundary styles and placement variants.
- Page-level app-icon fallbacks use `IconUtils.getCurrentThemeIconPath(size)`; the icons live in
  `src/shared/assets/icons/app/` (the old root `icons/` folder is gone).

## Firestore data

### Ratings and the `movies` projection

- New ratings are `ratings/{uid}_{positiveKinopoiskId}`; the rules bind `userId` to the caller and
  reject other new IDs. Random-ID legacy ratings stay update-only until an approved migration,
  and readers and `aggregateMovieRatings` pick one record per user and film: the canonical ID,
  else the latest legacy timestamp. Kinopoisk IDs are normalized to positive numbers; legacy
  string IDs stay readable.
- Only `RatingService` on extension pages writes ratings: the service worker has no rating write
  path, and content scripts and host pages must not get one. Comments are capped at 500
  characters and reviews at 5000; `RatingConfig` loads before `RatingService`; compact caches keep
  only `hasReview` and `reviewLength`, and Movie Details owns full review reads and editing.
- A rating's `createdAt` is `request.time` on create and never changes; a legacy rating without it
  may gain it once as the server time (`keepsRatingCreatedAt`). `RatingService.addOrUpdateRating`
  is its only writer, so streaks and seasonal achievements cannot be back-dated.
- Cloud Functions are the only writers of the aggregate fields on `movies/{kinopoiskId}`
  (`hasCommunityRating`, `hasRatings`, `ratingsCount`, `ratingsSum`, `avgRating`,
  `lastRatingUpdatedAt`). The rules reject client changes to them, and metadata writes
  (`cacheMovie`, `updateMovieCache`) strip them before `set(..., { merge: true })`.
- A `movies` document with `hasCommunityRating: true` is never deleted, because the Ratings page
  queries it; cache expiry only refetches its metadata. Only Cloud Functions delete unrated legacy
  documents: `cleanupUnratedMovies?dryRun=true` first, `?confirm=true` only after the owner
  confirms.
- Backfills of `lastRatingUpdatedAt` use the real latest rating time, never `serverTimestamp()`,
  which gives every film the same time and scrambles the order. A comment-only edit does not move
  it.
- Rating writes and Ratings-page hydration promote the metadata they know into the projection
  without replacing a complete title, poster or description with an empty or partial one, so a
  rated film never becomes an aggregate-only document. `cacheMovie(movie, true)` writes metadata
  even before the first rating's trigger has set `hasCommunityRating`.
- `getMoviesByAvgRating` keeps `orderBy(documentId())` as its tie-breaker. Legacy documents
  without `lastRatingUpdatedAt` are merged into the first page from the cached
  `getMissingSortFieldMovies()` scan.

### Ratings page

- `ratings.js` enriches each page with one `RatingService.getMovieRatingsBatch()` call, never a
  per-film loop. Only the `date` and `avg` sorts are ordered by Firestore (`avg-rating-desc` is
  forced while the average-range filter is on); my rating, title and year load every page and
  sort on the client, where ties compare movie IDs as strings to match `orderBy(documentId())`.
  Sort keys split at their last `-`.
- Rating writes must not delete `ratings_cache_{uid}`: `invalidateRatingsCache()` removes only
  `recent_ratings_cache`. Live updates insert new films directly only on the default newest-first
  view near the top of a visible tab; otherwise they wait behind `#ratingsLivePill`, so the grid
  never shifts under the user.
- Controls use `click` and keyboard handlers, never `mousedown` alone. "Edit rating" opens the
  shared rating dialog; the page's save updates the card at once and writes in the background,
  and a failed write rolls back only its card. `myRating`/`myComment` belong to the signed-in user, `rating`/`comment`
  to the featured rater.
- The old exploration ("sphere") view is gone: `tests/ratingsPageContract.test.js` keeps it out,
  and the service worker deletes its retired poster cache. Do not bring it back from old notes.

### Other collections

- Unrated films are never written to Firestore: their metadata and parsed KP/IMDb ratings live in
  `local_movie_cache_{kinopoiskId}` and are promoted on the first rating. Such a record may hold
  ratings without a film, so `getCachedMovie` ignores one without a title.
- Bookmarks: `FavoriteService` (`favorites`) is the only source; `WatchlistService` and
  `WatchingService` are deprecated and their pages only redirect. Statuses are `watching`,
  `plan_to_watch`, `watched`; «Избранное» is the `isFavorite` mark on top of one. A stored legacy
  `favorite` status reads everywhere as `watched` + heart (`FavoriteService.normalizeBookmark`,
  `matchesList`); `getFavorites(uid, 'watched')` also queries that status, `'favorite'` and
  `'all'` read every bookmark and filter in memory. Writes never store `favorite` again
  (`updateStatus` maps it). Consumers (Bookmarks, MovieCard, Ratings, News «Моё», Movie Details)
  read the heart from `isFavorite` and treat a leftover `favorite` status as watched + heart. Views with many cards read bookmark
  states once with `getBookmarksBatch(userId, movieIds)` and fall back to `false` when signed out
  or on failure.
- One-time moves `migrateLegacyFavorites` and `migrateRatedToWatched` (Bookmarks starts both
  after load) run once per account, not per computer: done is the field `favoriteMark` /
  `ratedToWatched` in `users/{uid}/settings/migrations`, written only after every batch, so a
  failed run repeats. The `chrome.storage.local` keys (`bookmarks_favorite_mark_migrated_v1_`,
  `bookmarks_rating_watched_migrated_v1_` + uid) are only a cache of it. An unreadable account
  document makes the move wait (a rerun elsewhere would bring back titles the user removed). A
  `permission-denied` refusal (unapproved account) is remembered in `chrome.storage.session`
  (`bookmarks_migration_denied_v1`) and not retried until the browser restarts.
- «Оценка → Просмотрено»: after a saved title rating `RatingService.applyBookmarkRule` calls
  `FavoriteService.applyRatingRule` (`statusAfterRating`: no bookmark or «Буду смотреть» →
  «Просмотрено»; «Смотрю» and «Просмотрено» stay), fires `bookmarks:changed` with
  `source: 'rating'` and shows a toast with «Отменить» (`undoRatingRule`). It never throws into
  the rating save.
- Custom collections open only inside Bookmarks (`bookmarks.html?filter=collection:<id>`), which
  owns their rename and delete (through `ConfirmDialog`). `collection/collection.html?id=` and
  `ratings.html?collection=` only redirect there with `location.replace`; build no second view.
- Episode ratings: private `seriesEpisodeRatings/{uid}_{kpId}`, keyed `season:episode`, are
  independent of the title rating both ways, and an episode write never touches public rating
  caches, genres, metadata or the watchlist. The server-only `aggregateSeriesEpisodeRatings` builds
  the public `seriesEpisodeStats/{kpId}`.
- Comment reactions: up to three types per user and rating in
  `commentReactions/{ratingId}_{userId}`, written in a transaction (`types` is canonical, the
  scalar `type` a legacy mirror). The rules allow `get` of a missing canonical ID that ends in the
  caller's UID so the first transaction can start. The catalog is `settings/commentReactions`
  (admins, up to 24 entries, image assets in Storage). Summaries are derived by
  `aggregateCommentReactions`, eventually consistent, and reaction writes never touch `ratings`.
  The rules refuse reactions to one's own rating (`isOthersRating`, which shares `ratingHasMovie`'s
  get); an older self-reaction can only be deleted. `toggleReaction` refuses it too
  (`OWN_COMMENT_REACTION`), and `CommentReactionBar.render({ readOnly })` shows the viewer's own
  review as counts only, hidden while empty.
- Users: a new `users/{uid}` document must carry `approvalStatus: 'pending'` and `isAdmin: false`
  (a missing field would count as legacy-approved), and users cannot change either. Pending and
  rejected users are signed out at every auth entry point. Writes to ratings, lists, collections
  and movies require `isApprovedUser()`. Other users' profiles include `email` and are readable
  only by approved users and admins.

### News («Новости»)

- `collectNewsFeeds` (`functions/newsCollector.js`, every 10 minutes, the third Cloud Scheduler
  job) is the only writer of `newsFeed/head`, `newsDays/{day}_{n}`, `newsBodies/{day}_{n}` and the
  server-only `newsState/*`; signed-in users read the first three (`isAuthenticated`, because rule
  `get()` calls are billed reads). Sources and feed addresses live only in `functions/newsSources.js`;
  the head carries their public list and health (`status` `down` after 3 failed runs in a row, or
  when a feed never answered) for Settings.
- Read budget: a page opens with the head and the changed parts of the newest day, a further day
  is 1-2 reads, an opened item at most 1 (`bodyRef` names its text part).
  `src/shared/services/NewsFeedService.js` caches parts by id and `rev`, and reads nothing
  until the next run is due. Keep parts under `PART_BYTE_LIMIT` (750 KB, well below 1 MiB), keep
  long fields as JSON strings or `bodies.{id}` strings (not maps of maps) so index entries stay
  few, and never query collections: retention deletes days older than 7 by id from the head.
- Text comes from RSS, else from the article's page where the source names its `pageText`
  element (owner's decision, 2026-12-05, reversing the RSS-only rule of 2026-12-04). Page text
  is kept only when it says 40+ characters more than the teaser, is stored like RSS text in
  `newsBodies` with `bodySource: "page"`, and the page then says «Текст статьи с сайта …».
  `pageText.blocks: "p"` keeps `<p>`/headings/long `<li>` of the element, `"all"` all its text
  (mirf's `news-html__content` divs, Shikimori's `<br>` text). A YouTube `<iframe>`/`<embed>` in
  the item's HTML becomes `video.youtubeId`; a plain YouTube link does not.
- The page also reads the article itself when an item opens (`src/pages/news/newsArticle.js`,
  DOMParser, the outlets in `host_permissions`) and shows it when it is 40+ characters longer
  than the stored text or teaser: the collector's server (us-central1) times out on Russian
  outlets (Kinonews, Cinemaplex, Film.ru feeds fail with DOMException code 23, a timeout), and
  Shikimori's RSS ends texts with «…». The browser reads more outlets than the collector:
  `ARTICLE_LAYOUTS` (CSS selectors) must cover every collector `pageText` source, may add others
  (TheWrap, Collider, Den of Geek, IGN, MyAnimeList, Film.ru), and an outlet without a layout
  falls to `genericArticle` (the parent of the `<p>` elements with the most text, 400+
  characters). `UNREADABLE` (Crunchyroll, Кино-Театр.ру, KG-Portal) and YouTube are never
  fetched. `tests/newsArticle.test.cjs` checks that every readable source has a host permission.
  Blocks are strings with marks (`## ` heading, `> ` quote, `• ` list item; `splitBlock` /
  `joinBlock`): the page draws them and translates the text without the mark. Noise is removed
  only inside the article element, never in the whole document (Variety's article sits inside
  an element a document-wide selector would drop). A late longer text drops a translated body
  and translates again.
- «Чьё кино» (`settings.origin`): `itemOrigins` takes the linked titles' `originCountries`, and
  when none is known `textOrigin` guesses from the Russian copies of the story (`RU_ORIGIN_MARKS`,
  Russian names via `RU_GIVEN_NAMES`/`RU_SURNAME`) and the outlet (`RU_CINEMA_SOURCES`). A story
  with no Russian copy is always `foreign`. Both flags off normalize back to foreign.
- Article pages (`functions/newsPageMedia.js`): new items, then stored clusters of the last 48
  hours, at most `maxPageRequests` (40) pages a run, opened for a missing video (until
  `pageChecked`) or missing text (until `textChecked`). A stored cluster's page text joins the
  day's last body part with a merge write and bumps its `rev`. The first YouTube player (or
  Shikimori's `data-href` placeholder) becomes the video, a source's `pageVideoFile` pattern
  gives `video.file` (mirf's and kino-teatr's own MP4s; film.ru's answer other sites with 406, so
  it has none), `og:image` fills a missing picture. Pages are decoded by their charset
  (kino-teatr is windows-1251). Both marks are set unless the page may answer later (network
  error, 5xx); `pageMedia: false` excludes a source (Crunchyroll's pages are a JS app). The page plays `video.file` in a `<video>` only for https `.mp4`/`.webm` URLs. Days are
  Asia/Tbilisi dates; after a feed's first success only items of the last 48 hours are added.
  TMDB links use the shared key pool with a per-run request cap; an empty answer is cached for 3
  days only and a failed request not at all (the candidate stays in `pendingLookups`).
- Filters are pure functions of the stored items and `DEFAULT_NEWS_SETTINGS` (version 2);
  settings are `chrome.storage.local['newsSettings']`, mirrored to `users/{uid}/settings/news`.
  `selectMainEntry` picks the publication that leads a cluster by `preferLang` among allowed
  languages, sources and kinds; only the stored main one has a body (`displayIsStoredMain`).
- Languages: every source and item has `lang` (`en`/`ru`) and `kind` (`editorial`/`blog`/`promo`;
  official trailers are editorial). Feeds are decoded by `Content-Type` or `<?xml encoding?>`
  (Кино-Театр is windows-1251). Russian rules use `ru()` in `newsTagging.js`: `\b` does not see
  Cyrillic. Headlines are compared only within one language; across languages a cluster needs
  the same TMDB title, a shared specific type and at most 24 hours. Russian candidates are
  searched with `ru-RU` and cached under `ru:` keys; titles carry `originCountries`.
- DTF has no usable RSS: `api.dtf.ru/v2.1/timeline` (`format: "dtf"`), editorial from new
  entries, blogs and promo only from the day's popular list with `blogMinLikes`.
- One honest User-Agent for every feed. A site that refuses it is shown as down (KG-Portal
  answers 403); never tune the agent per site to get past a refusal.

## Identity, caches and aggregation

- `IdMappingService` keeps TMDB `movie:` and `tv:` namespaces apart; title heuristics never produce
  IDs, and quota or API errors never write negatives. Reverse lookups (`kp:{mediaType}:{id}`)
  trust only `VERIFIED` mappings: exact TMDB external IDs, admin verification, verified provider
  exceptions or verified context. Their negatives carry `{ attemptedAt, retryAfter }` (legacy ones
  without it are stale) and `metadataRecoveryVersion` (currently 4); `forceRefresh` bypasses them.
  Canonical Movie Details URLs never require a TMDB ID.
- Admin-verified mappings live in Firestore `tmdbKinopoiskMappings`, with
  `tmdbKinopoiskReverseIndex` as the transactional uniqueness lock; local storage is a derived
  cache. A curated override needs a completed provider lookup and a check of the canonical KP
  document, never a title match. Known exceptions: KP `1309570` → `movie:634649`, used only after
  the real external-ID lookup comes back empty; the Raimi trilogy (TMDB 557/558/559 → KP
  838/2898/82441), which wins over conflicting shared mappings.
- Kinopoisk's `externalId.tmdb` is not unique and can be wrong: an obscure record may carry a
  famous film's ID. Among candidates `_pickExternalIdCandidate` takes the most voted, a record with
  few KP votes is accepted only after TMDB's IMDb ID, and automatic `exact_external_*` mappings are
  rechecked in the background 30 days after `checkedAt` (a failed or empty answer changes nothing;
  manual and shared ones are never rechecked). A cache that stores its own KP IDs reads
  `getKnownKinopoiskIds()` so that corrections reach it. Movie Details leaves a record that borrowed
  a famous title through `findSupersedingKinopoiskId()`, before anything else loads for it.
- `MediaAggregatorService` builds the `UnifiedMovieDTO` with `kinopoiskId > 0` as the root
  identity. Identity status (`VERIFIED`/`UNVERIFIED`), metadata quality and field provenance
  (`_meta.fieldSources`) stay separate, and so do provider ratings (`rating.kp`, `rating.imdb`,
  `rating.tmdb`): a badge never shows TMDB as KP.
- Cached DTOs heal through schema markers (`logoSelectionVersion`, `relationsSchemaVersion`,
  `castSchemaVersion` and the like): an older DTO is aggregated again once, a newer one is left
  alone so clients sharing the Firestore cache do not rewrite each other. Raise the marker when
  the shape changes. A KP-only DTO is not a warm cache while TMDB is configured. Relation arrays
  and their flags never go into shared writes. A TMDB-only DTO stays `UNVERIFIED` and
  `localOnly`, carries `provenance: 'synthetic-tmdb-only'` and never replaces another record.
- `clearMovieCache=1` on a Movie Details route clears only that film's local metadata and reverse
  mapping, never community documents or the whole mapping cache.

## Providers and quotas

- **Kinopoisk API**: the breaker in `kinopoisk.config.js` keeps a six-hour exhausted marker;
  `kinopoiskProxy` answers `KP_QUOTA_EXHAUSTED`, `KinopoiskService` maps it to
  `QuotaExhaustedError`, and `IdMappingService` leaves the remaining candidates unresolved without
  new attempts.
- **Kinopoisk search**: `KinopoiskService` keeps Kinopoisk's own result order. GraphQL
  (`KinopoiskGraphqlService`) answers first; its query texts are byte-exact copies of the site's,
  since the server rejects others, and `tests/kinopoiskGraphqlService.test.cjs` pins them by
  checksum. Hidden offscreen frames are the fallback: `SEARCH_FRAME_SLOTS` (2) run in parallel
  and results are routed by `requestId`. The scraper acts only in frames carrying
  `#agy_req_<id>`, and the ID ends at the first character that cannot belong to it because
  Kinopoisk appends `?socialAlias=...` for signed-in users. Among same-named results only the one
  whose localized and original titles both match counts; a nearer year alone decides nothing. A
  «ничего не найдено» page answers at once, and rating-required searches wait for the result
  cards' ratings to hydrate.
- **TMDB**: all requests go through `TMDBService`, and through `tmdbProxy` unless the ignored local
  config supplies a token. Requests abort after 12 s, and a page sends at most
  `TMDB_PROXY_MAX_CONCURRENT` (6) proxy requests at once because the proxy cold-starts instances
  under bursts. TMDB publishes no daily remaining-requests figure: never show an `N / N` quota for
  it.
- **IMDb**: ratings come from the `imdbRatings` function (`functions/imdbRatingsProxy.js`). Direct
  title pages (HTTP 202 bot challenge) and the suggestion API (no CORS) are not used for cards.
  The proxy's back-off is shared through
  `localStorage['movielist:imdb-ratings-proxy-unavailable-until']`.
- **The Numbers** (`TheNumbersService`, opt-in, personal use): verified source URLs first;
  generated slugs are validated against title, year tolerance and `#movie_finances`; an exact year
  wins over a one-year verified mapping; no cookies; a 24-hour cache; a failure never blocks
  Movie Details.
- **Box office charts** (`BoxOfficeService`, the «Прокат» page): The Numbers' weekend chart,
  all-time worldwide and domestic records and `/market/{year}/top-grossing-movies`, parsed as text
  (fixtures in `tests/fixtures/the-numbers/`). Its market and genre pages are gone (404), so genre
  shares and year totals are sums of the yearly top 100 and the page says so. A year table's
  gross is what a film took in that calendar year (December releases appear in two years).
  Its distributor names are cut short ("20th Century Stud…"); `DISTRIBUTOR_NAMES` restores the
  known ones. «Мир» on the genre and year tabs reads `/box-office-records/worldwide/all-movies/
  cumulative/released-in-{year}` (films released that year, whole run, no genres); genres come
  from the US tables of that year and the next by slug, else `worldGenre` maps the TMDB match's
  `genreIds`; only the shown year asks TMDB (`marketFilms(year, { lookUp: true })`), and the
  twelve-year genre trend counts films whose genre is known (US table or cached match, read with
  `matchFilms(..., { search: false })`). Background answers repaint through requestAnimationFrame
  (a hidden tab repaints once visible); `render()` must never cause another repaint by itself,
  skips identical markup and updates the panel in place (`paint`/`morphChildren`: rows keyed by
  `data-mk`, bars by `data-key`), so focus, selection and posters survive; never go back to
  `innerHTML` replacement. Repaints wait while a pointer is down, because a button replaced
  between mousedown and mouseup loses its click. Data requests live in `requestData()`;
  «Рекорды» errors are per scope. Bar charts are drawn at their measured width (ResizeObserver),
  so SVG text stays at the type scale. The running year never shows a change (no same-period
  figure exists) and its bar is `.is-partial`. Cached in
  `box_office_v1_*` (weekend 6 h, records and the last two years a day, older years 30 days;
  the weekend before is one `weekend_previous` key checked by its path), fetched one at a time
  with a 15 s timeout; a failed, timed-out or empty refresh (`BOX_OFFICE_PARSE_EMPTY`: a parse
  with no films is never cached) returns the last copy marked stale. TMDB searches go through one
  queue per service (`queueMatch`, `MATCH_CONCURRENCY` 4, `first` for rows on screen). Films
  match TMDB by `pickMatch`: the same normalized title within a year (a dated candidate when The
  Numbers' year is known), else (only with a year) a title
  holding the other's every word or sharing most words in the same year. Non-English films have
  no English title in ru-RU results, so `findTmdbFilm` also searches en-US and keeps the ru-RU
  result with the same id. Cached in `box_office_tmdb_matches_v3` (misses kept 3 days; bump the
  key when the rules change). No match means no poster and no link, never a guess. A match opens the film page by
  `resolveTmdbId`, like Home's TMDB-only cards (`BoxOfficeService.filmPageUrl`).
  Home's «Сейчас в кино» (`HomeBoxOffice.js`) is a list panel at the bottom of the page, beside
  «Выбор сообщества»; it starts when the page is idle and stays hidden until a chart is there. The film page asks
  `findChartPlace(sourceUrl, { year, titles })` once The Numbers lookup ends, found or not: the
  weekend chart only for this or last year's films, then the worldwide records, matched by The
  Numbers slug, or without one by the same normalized title within a year (The Numbers' own
  slugs move the article, so a new film's page is often not found). The place rides on
  `movie.boxOfficePlace` and shows in its own «Прокат · The Numbers» group when there are no
  The Numbers figures. «Прокат» marks `?film=<slug>` and scrolls to it once.
- **Usage**: `QuotaTrackerService` (Home, PersonDetails) only records and never changes fetch or
  fallback behaviour. Firestore usage comes only from the admin-only `firestoreUsage` function
  (Cloud Monitoring; it can lag by minutes and needs `monitoring.timeSeries.list`); usage
  snapshots are never stored.

## Card ratings

- `movie_card_ratings_v4` (cap 1000) is the shared card-rating cache. `kp:<id>` is the canonical
  record for Home, Catalog, Movie Details and Ratings, and the newer of it and a `tmdb:` alias
  wins. A pending record carries no `imdbCheckVersion`, so `ProviderRatingsBackfill` does not take
  it for a real "no IMDb" answer. Parallel writes share a Web Lock.
- Sources run cheapest first: Kinopoisk GraphQL, then one `imdbRatings` call for every pending
  card, then the hidden KP movie page only for what is still missing. Cached ratings paint as
  soon as a card is observed, fetching starts near the viewport, and each card takes its answer
  without waiting for the others. `MovieRatingsEnrichmentService` cancels work for cards that
  leave the viewport, and its scheduler stays the only place that deduplicates physical
  requests. Leaving a page sends one `KINOPOISK_OFFSCREEN_CANCEL_SESSION`.
- Provider ratings print one decimal (`MovieCard.formatProviderRating`) and keep their badge place
  in every state; a person's score is never shown as one. Only Movie Details calls
  `RatingsRefreshService`.
- `kpState: 'forming'`: a known KP ID with votes (`votes.kp`) and no rating yet. The card shows
  «КП» with a clock and the vote count in the tooltip, Movie Details «Формируется»; it is a
  negative record, so it is asked again. «—» stays for no KP title or no votes.
- A TMDB card's `tmdb:` record is dropped (`HomeMovieNavigationService.forgetCardRatings`) when a
  person picks its title (always) or the film page resolves it (only without a KP rating), so
  Home asks again instead of keeping «КП —» until expiry. A pick is `userChosen` and passes the
  enrichment identity check without the TMDB title/year match.

## Player and sources

### Selection and progress

- `PlaybackController` (with `PlaybackSelection`, `PlaybackRuntime` and `AutoNextCoordinator`)
  owns host playback state and is the only writer of progress. Movies have `null` season and
  episode; Season 0 is valid and never leads into Season 1.
- Explicit selections (`SEASONS_TAB`, `RESUME`, `NEXT_EPISODE_HERO`, `PLAYER_PROVIDER_PICKER`)
  override stored progress and preloaded state in `handleWatchClick`, `mountPlayer` and
  `SeasonvarParser`; a preload of another season is refetched for the requested one. A provider
  switch keeps the canonical season and episode (`source: 'PROVIDER_SWITCH'`), and the
  `PLAYER_READY` and `EPISODE_CHANGED` listeners check `isExplicitSelection`.
- After an async `ProgressService.getProgress()`, revalidate film, frame, source request and
  `PlaybackController.selectionVersion` before sending `RESTORE_PROGRESS`. Progress writes are
  throttled to 15 s and flush at once on pause, end, provider switch, episode navigation (old
  episode first), close and destroy. Opaque mounts never overwrite progress with 0, and a report
  without an episode is saved under the canonical one, never with a null season or episode. A
  new episode starts at its selection's `initialTimestamp` (0 when it has none) once the old
  position is flushed; an explicit choice (picker, seasons tab, arrows, hero next, auto-next)
  writes that start at once (`_saveSelectionStart`, not for `OPAQUE` sources or broadcasts). A
  film's progress has no season or episode, even from a provider serving it in parts. Provider frames report every 30 s, and at once on pause, on a settled
  seek (1 s) and on `pagehide`, but not before 5 s of playback (a pause there must not replace
  the position being restored). `RESTORE_PROGRESS` carries the stored `timestamp` (films
  too; 0 once completed) or, for an explicit selection, its `initialTimestamp`; the cleaner
  seeks the content video once (−10 s), only on the named episode, within 45 s, before 20 s
  were played and when the local resume is not already within 20 s.
- `ProgressService.saveProgress` runs only the newest queued write of a title. A dropped write
  that carried `completed: true` hands it to the write that replaced it, for the same season and
  episode only (`_droppedCompletions`); test: `tests/progressCloudSync.test.cjs`.
- Progress is shared with the Android TV app through `watchProgress/{uid}_{kpId}`: one document
  per title with only the current season, episode and seconds (no per-episode history),
  overwritten on an episode change. `ProgressService.saveProgress` sends it after the local
  write (an unchanged position is skipped); `getProgress` takes a newer cloud copy (at most
  2.5 s of waiting), `getAllProgress` and Home's «Продолжить» take all of them through
  `syncAllFromCloud()`. The newer server `updatedAt` wins over the local `updatedAt`, and a 0
  never replaces a real position of the same episode. Test: `tests/progressCloudSync.test.cjs`.
- Adapters declare `progressConfidence`: Seasonvar, HDRezka, AnimeGo and torrents are `RELIABLE`,
  KinoGo and Ex-FS `PARTIAL`, Rutube `OPAQUE`. Completion needs `RELIABLE`: 90% for
  content over 120 s, a real `ended` below that. Auto-next also needs direct season/episode
  support, `supportsEnded` and a real `ended`, and any lifecycle change cancels its countdown.
  The one `PARTIAL` path: a native-bridge frame (Alloha, Collaps, KinoGo, Ex-FS; not Veoveo)
  whose cleaner, in canonical mode and with no host request in flight, sees the host's
  confirmed episode end (`ended`, or the last 3 s of more than 120 s) posts
  `PLAYER_EPISODE_ENDED` once per loaded episode; `PlaybackController.handleFrameEpisodeEnded`
  takes it only for the active bridge source and the canonical episode (never a film, a
  broadcast or a watch room) and marks the runtime `endedSignal: 'FRAME_CONFIRMED'`, which
  `canAutoNext` accepts in place of `RELIABLE` + direct support. A seek back
  (`PLAYER_EPISODE_RESUMED`) or any episode change undoes it, and the provider's own move to
  the next episode (`EPISODE_CHANGED`) cancels the countdown, so nothing switches twice. A
  frame-reported end is not a completion: no `completed`, no EpisodeHistory. Tests:
  `tests/frameEpisodeAutoNext.test.cjs`, `tests/playerFrameEndAndRestart.test.cjs`.
  Only reliable completion writes `EpisodeHistoryService` by itself; the others need the manual
  toggle.
- Opening and credits skip: the player asks, never the page pushes. The cleaner posts
  `PLAYER_SKIP_SEGMENTS_REQUEST {requestId, duration}` on every `loadedmetadata` /
  `durationchange` of its video; `answerSkipSegmentsRequest` answers twice with
  `PLAYER_SKIP_SEGMENTS` (at once `episodic`/`automatic`, then the segments) for the
  canonical selection, and drops the answer if the episode changed meanwhile. A selection
  change posts `PLAYER_SKIP_SEGMENTS_RESET`. `SkipSegmentsService` (lazy, cached in
  `chrome.storage.local` under `skipSegments:v1:`) rejects any source whose episode length
  differs from `duration` by more than 20 s: other cuts move the opening by up to 90 s.
  `PlayerSkipControls.decide` is the whole policy; «Следующая серия» clicks the cleaner's own
  next arrow, so it goes wherever that arrow goes. Automatic skipping is one seek per
  segment (Venom switches its engine after three quick seeks) and is off in broadcasts and
  watch rooms. Test: `tests/playerSkipSegments.test.cjs`.
- Resume on Movie Details: the hero's main button says where it starts
  (`getHeroWatchState`: «Продолжить · S2E3», «Продолжить с 1:12:30» for a film's position of
  at least `HERO_RESUME_MIN_S` (60 s) not within a minute of its end, else «Смотреть»), and
  «С начала» / «Серию с начала» under it restarts the film or that episode. A restart waits in
  `pendingPlaybackRestart` and reaches the player as `PLAYER_RESTART` instead of
  `RESTORE_PROGRESS` (before `PLAYER_START`), or in place when the title already plays; the
  cleaner then seeks to 0, drops its local position and skips every resume for 45 s. A
  resumed position comes back as `PLAYER_RESUMED` (or the controller's `onTimestampResume`)
  and shows «Продолжаем с … · С начала» over the player for 6 s (`#playerResumeHint`), never in
  a broadcast or room. Test: `tests/movieDetailsHeroContinue.test.cjs`.
- «Watched through» (`isEpisodeWatchedThrough` in `PlaybackSelection.js`): a series position
  at 90% or within the last 3 min (capped at 15% of the episode; content of 2 min or less never)
  makes `resolveWatchTarget` move on like a completion (`NEXT_AFTER_WATCHED`, from 0). Length:
  the progress `duration`, else the catalogue runtime the page passes
  (`getEpisodeRuntimeSeconds`, re-checked when the season loads); with neither, or no known next
  episode, it resumes. A next episode announced but not out (`movie.nextEpisode` in the future)
  gives `NEXT_NOT_RELEASED`: the hero says «Пересмотреть · S1E9» and plays it from 0. This is a
  resume target only: it writes no `completed` and no EpisodeHistory. Home, Profile and
  Bookmarks show the stored episode as is (they have no season metadata).
- Released episodes (`getReleasedSeasons` / `getReleasedEpisodes`, `isAirDateReached`): a
  date-only air date counts from the start of that local day; undated episodes after the last
  aired dated one are placeholders; summary seasons are capped at TMDB's last aired episode and
  `nextEpisode`, and regular seasons with nothing out are dropped (Season 0 only when its
  premiere is ahead). The page reads the catalogue through `getReleasedMovie()` (picker, arrows,
  auto-next, watch target) and keeps `selectedMovie.seasons` complete so an episode appears on
  its air day. `MovieDetailsManager.resolveAdjacentEpisode` only applies the provider layout and
  calls the shared `resolveAdjacentEpisode`; VM harnesses that call it must load
  `PlaybackSelection.js` first. Test: `tests/episodeReleaseContinue.test.cjs`.
- The episode picker («Серии», `#playerEpisodesListBtn`) and dialog toggles react to `click` only:
  with `mousedown` the press opens and the following `click` closes. Picker clicks go through
  `playSelection()` with error handling. Capability methods (`supportsEpisodePicker()`,
  `supportsDirectSeasonEpisode()`, `getSelectionMode()`, `applySelection()`) decide whether it
  shows; Seasonvar is `DIRECT`, while KinoGo and Ex-FS use the host picker through
  the versioned `APPLY_PLAYBACK_SELECTION` bridge. In-place switches trust only the typed result
  of `PlaybackController.applySelection()` and never assume an opaque provider switched. A
  catalogue Season 0 is listed as «Спецвыпуски», and not at all for a `NATIVE_BRIDGE` source
  (the bridge takes seasons from 1).

### Native provider frames (KinoGo, Ex-FS, Allplay balancers)

- `PLAYBACK_SELECTION_RESULT` counts only from the active frame's window and expected origin,
  with matching provider, season and episode and status `APPLIED` (`DISPATCHED` is not success).
  A newer request or `RESET_PERMANENT_VIDEO` invalidates older ones, and cleaner-side success is
  a strict `true` after the provider DOM confirms it.
- From the moment a source is chosen (`holdNativeProviderReports`) until
  `syncNativeProviderEpisode` has moved the frame to the selected episode, its reports of another
  episode are ignored. A frame that cannot reach the episode ends `unavailable` (reason
  `episode-unavailable`, which never moves to another source by itself), never playing another
  episode under this one's name. Only a non-Allplay frame asked for S1E1 by `HERO_WATCH` or
  `PROVIDER_SWITCH` may keep playing what it opened.
- Allplay balancers attach the episode stream only from their own play control, so
  `player-cleaner` redirects `play()` to it, and `startProviderVideo` never resumes an element
  whose `mreLoadedMenuKey` differs from the menu. Their episode is known only from the
  `data-select` menus read when the media's metadata loads; the host sets aside reports of
  another episode. Auto-advance is reported (`noticeLoadedMenuEpisode`) only after the frame was
  confirmed on the host's episode and with no host request in flight; a load of another episode
  within 10 s of an `APPLIED` is the provider undoing it and is put back (twice at most).
- Every Allplay frame (Ex-FS, KinoGo's stravers/allarknow/stloadi mirrors, Alloha) opens a series
  on its last episode, and its menu drops to the first episode some time after a season change.
  `BaseParserService.getFrameUrl` puts `season` and `episode` into its address; the Ex-FS and
  KinoGo adapters decline an episode other than the address's (`_frameAddressNamesOtherEpisode`)
  and the page opens the frame again (also when an in-place apply is declined with no frame).
  The `data-select` bridge confirms an episode already open without pressing it, waits after a
  season click for the rebuilt menu to settle, and answers `APPLIED` only once the episode has
  held (1.5 s after a season change). The frame sends `PROVIDER_EPISODE_LAYOUT` (its seasons and
  the loaded season's length); for the active native source the arrows and «Серии» follow it
  (`applyProviderEpisodeLayout`), since its numbering can differ from the catalogue's. A film it
  serves in parts (host navigation state `film: true`) opens on part 1 and the frame's own
  arrows switch parts.
- KinoGo: `KinogoParser.search(title, year, { mediaType })` gets a real year or `null`, never a KP
  ID. `mediaType`, and `seasonNumber` for season searches, are part of every search cache key;
  candidates are filtered by `isSearchResultCompatible()` before ranking, and Movie Details
  ignores source caches without a matching media type. Series prefer the `kinogo.my` mirror and
  the matching season page. Episode changes never reuse another season's preloaded sources, and
  explicit season remounts bypass cached embed tokens. Its pages can return an HTML 404 with a
  successful load event, which the cleaner reports as `PLAYER_SOURCE_STATE`; raw fallback URLs
  must not replace the canonical parser mount.
- Ex-FS search: cards are `.srx-item` (`.srx-title a`, year in `.srx-meta a[href*="/year/"]`),
  30 per page, newest first. `ExFsParser.search` reads further pages (DLE `search_start`) only
  while no strong match (same title, year ±1) is found, at most `MAX_SEARCH_PAGES` (5); a
  failed later page keeps the earlier matches, a failed first page throws. Films never take a
  `/serials/` or `/tv-show/` page, series never a `/film/` one.
- The header arrows publish `PLAYER_EPISODE_NAVIGATION_STATE`, and late frames ask with
  `PLAYER_EPISODE_NAVIGATION_REQUEST`; the answer also resends `SET_CANONICAL_PICKER_MODE`, which
  is otherwise sent only for 3 s after an update and missed by a slow KinoGo mount. Dock controls
  are `display: grid !important`, so an arrow is hidden only by an inline `!important`
  (`setEpisodeArrowVisible`).
- The player chrome («Тишина», approved 2026-12-01) is one layer for every source: the
  `<style>` that `player-cleaner.js` injects is the only styling inside a provider frame (no
  `player.css` there), and `player.css` repeats it for extension pages. Provider resets
  (Allplay) force `border-box`, so a sized piece sets `box-sizing` with `!important`. The dock
  is a shade with `pointer-events: none` (a click on it pauses the film); its children take
  clicks only while it has `.is-shown`. The centre ▶ shows only on a paused film, in the buttons' light glass (rgba(255,255,255,.14), no frame, no shadow, 16px corners; owner, 2026-12-02: the mockup has none, the owner wants one in the new look). Its look lives in three places: the inline styles at creation, the cleaner's `<style>` and `player.css`; `tests/playerVisualContract.test.js` pins it.
- Chapters on the bar come from `PlayerSkipControls`' segments (`onSegments`): cuts are a
  `mask-image` on `.player-progress-track`, so fill, buffer and torrent parts follow them, and
  the time reads «0:42 / 47:12 · Заставка». No segments, one piece. The skip button stays on
  screen when the row fades and sits above the bar while it shows.
- Settings are one two-column panel (`PlayerSettingsMenu.layout`): sections with their value
  (`data-section`, role `tab`) and the open section's choices. A choice dispatches
  `player-settings-change`, which redraws only the values (`renderMainView(false)`);
  `refreshCurrentSettingsView` compares the pane's first child, so a late provider refresh
  never replaces a newer section.
- The player's «Серии» and E open the host's list: the host adds `picker` to
  `PLAYER_EPISODE_NAVIGATION_STATE`, the player posts `PLAYER_EPISODE_PICKER_TOGGLE`. A new
  frame message type must also go into `isTrustedPlayerMessage`, or the host drops it.
  Shortcuts N, S and E join the old ones; letters are read by `event.code`
  (`shortcutKeyOf` in the cleaner, `playerShortcutKey` on the host), so the Russian layout works.
- Rutube needs no wrapper: the manifest injects `player-cleaner` into `rutube.ru/play/embed/*`,
  so its embed gets «Тишина» once Rutube creates its `<video>` (its direct HLS plays on the page
  anyway). A transparent stand-in over the embed was tried on 2026-12-01 and dropped: two
  chromes stacked and some videos never started. Veoveo (`player.shortener2.link`) holds a plain
  `<video>` in its own frame but loads it only after its own start click; it is not in the
  cleaner's matches yet (deferred).
- «Кинозал» (movie-details.html): `.video-modal.cinema` holds only the stage; the old header
  (`#playerTopBar`, title, `#playerNavControls`, the source toolbar, `#watchRoomControls`,
  `#minimizeVideoBtn`, `#closeVideoBtn`) and the episode picker live inside `#playerStage`, over
  the picture, with every id kept. The bar fades through `.player-stage.is-quiet`, set by the
  player's `PLAYER_CONTROLS_VISIBILITY` and cleared whenever a new source loads (a frame
  without our controls never reports). The stage redefines the `--ui-*` and `--theme-*` tokens
  to dark values: the player is dark in both themes. `WatchEntryController` turns its toggle
  into the source pill and, inside `.cinema`, moves `#torrentEntryBtn` and `#sourceDubControl`
  into the pill's list. The room controls are the `#watchRoomControls` panel opened by
  `#watchRoomTogetherBtn` (`toggleWatchRoomPanel`); a blocked autoplay opens it. «Свернуть» (and a
  click beside the picture; the old paused restore dock is left for picture-in-picture) sends
  the player `PLAYER_PRESENTATION { mini }` (again on every `PLAYER_CONTROLS_VISIBILITY` while
  mini), and the cleaner's `.mre-mini` hides its dock, centre button, skip, settings and
  prompts even on pause; it is
  `toggleMiniPlayer`: `PlayerModalController.minimize({ mini: true })` adds `mini-overlay` to
  `minimized-overlay` (so the dialog stack treats it as closed), keeps playing and unlocks the
  page; movie-details.css fades minimised dialogs, player.css keeps the mini one opaque.
  Episode rows read `seasonsBrowserCache` and load a missing season once
  (`getPickerSeasonDetails`). Seasons and episode ranges are single-line strips (never wrap):
  `bindPickerStripWheel` maps the wheel to sideways scroll and binds the `.picker-strip__arrow`
  buttons (shown by `updatePickerStripArrows` only at an end with more beyond), and
  `revealPickerStripItem` centres the chosen one. Frames match through `buildPickerDetailLookup`,
  which shifts TMDB's numbers when a season continues the previous one's (One Piece). Ranges and
  the «№» search start together at 125 episodes (`PICKER_EPISODE_RANGE_MIN_TAIL`). The source pill's quality comes from `SourceQualityMemory` (what
  the source showed for this title) and updates when the frame reports another. The skip button
  of «Тишина» stands in the control row and moves over the bar only below 600px.
- Player fonts: Inter (400/500/600, OFL) and Onest (600, OFL) live in `src/shared/assets/fonts/`
  (already web-accessible). `player.css` declares them and `#playerStage` overrides
  `--font-family`; `player-cleaner` loads the same files into provider frames as bytes through
  `document.fonts`, so a provider's CSP cannot block them. Only the player uses them.
- Settings «Источник»: the frame sends `PLAYER_SOURCE_LIST_REQUEST` and `PLAYER_SOURCE_SELECT`;
  `PlayerHost` answers `PLAYER_SOURCE_LIST` from the source pill's own buttons and clicks the
  chosen one, so switching takes the normal path. No list outside Movie Details, empty on live.
  Each item carries `quality` and `signal` (0–4) from the pill buttons' `data-quality` and
  `data-signal` (`PlayerSources.refreshSourceButtonStates`); never invent either: search
  results report no quality except Rutube, the rest comes from `SourceQualityMemory`.
- Source quality before playing: the source's own answer first (`probeSourceQualities`, one
  light request per provider, cached per title for 6 hours in `movieExtension.sourceProbeV1`),
  then `SourceQualityMemory`, else empty. Collaps mirrors answer only their frame and Veoveo
  hides playlists behind its API, so neither has a quality before playing. The HDRezka probe is
  skipped while HDRezka plays (its player reports the quality; a second streams request broke
  `tests/hdrezkaProviderBrowser.cjs`). Signal rules: the comment on `getSourceSignal`.
- Film credits and in-player rating cards: for a film `answerSkipSegmentsRequest` replies
  `{ episodic: true, film: true, episodeKey: 'film:<kinopoiskId>' }` (for `OPAQUE` sources
  `episodic: false, film: true`, so timeline chapters stay off while near-end rating still works);
  `SkipSegmentsService.getFilmSegments` reads what the player found, then TheIntroDB trying
  `tmdb_id` and falling back to `imdb_id` on miss (no length to compare: only the second-half and
  30-minute bounds apply; a film's intro is not a chapter). When no DB entry exists, the frame
  finds credits in the last 15% for videos > 600 s in two ways: (1) a one-shot background binary
  search via `GhostPlayer` (`shouldProbeCredits` / `_inspectCreditsFrame`, ~8–9 probes once the
  film plays steadily with `FILL_MIN_AHEAD_S = 12` s buffered, paused immediately on seek/hover)
  and (2) live playback sampling (`probeCredits`, once a second, 12 s after a film frame, one
  missed second allowed inside the run -> `PLAYER_CREDITS_DETECTED { filmKey, start, duration }`,
  kept in `skipSegments:v1:detected2:film:<id>` (`detected:` held the older classifier's finds and
  is no longer read), up to four lengths, ±20 s; seeking straight into credits for 6 s activates
  the rating card and «Титры» status without saving a late start time). Both read frames at
  `PlayerSkipControls.CREDITS_FRAME_WIDTH/HEIGHT` (128×72); the background bisection checks a
  «film» frame again 5 s later (`CREDITS_RECHECK_S`) and confirms with two frames (hi + 15 / + 30),
  because credits over a picture have frames without text between blocks. Check the classifier
  against real frames before changing thresholds: the ghost video sought through a synthetic
  `mousemove` on `.player-progress-track` gives true frames; setting its `currentTime` directly
  does not (its hls.js is stopped and shows stale frames).
  Detections are per video length, so another cut of the film (Allplay's «Версия»:
  театральная / режиссёрская) starts with none; `SkipSegmentsService.creditsHint` moves the
  nearest cut's credits length onto the new length, the host sends it as `creditsHint`, and the
  background search checks hint + 10 s (credits) and hint − 20 s (film) before anything else;
  a contradicted hint falls back to the full search. A hint is never shown unconfirmed. Without
  a hint the first viewing of a cut waits for the full search (~25–30 s after playback settles).
  `PlayerSkipControls.looksLikeCredits(data, width)` matches white text over a picture at 128
  wide (light grey upright strokes ≥ 0.55% of the frame on ≥ 6 rows; KP 345 and 75871 measured
  0.55–6% in their credits, ≤ 0.44% in their last minutes before them; stairs and night streets
  mid-film reach it, so it is only safe in the tail), pure-monochrome credits on a dark or plain
  card (`avgChroma < 3`: such cards measure 0–1, while dark scenes keep a tint of 3–9 and are
  refused — the basement of KP 345 had put «Титры» 13 min early) and coloured text on black
  (`avgChroma >= 10`, `median < 8 && near >= 0.68` with the background pixels' own chroma `< 6`;
  KP 7118's red names measured 0.6–4.4 there, its scenes 15–40).
  `PlayerSkipControls.shouldOfferRating` triggers `#playerRatingPrompt` (windowed, lifted above
  `#playerAutoNextPrompt` via `:has()`) and `.player-rating-inline` (fullscreen only) at credits,
  detected credits, near-end fallback (6% capped at 5 min for films, 8% capped at 2 min for
  episodes) or `ended`, reusing `saveRating` / `RatingDialog` for films and `rateEpisodeByNumbers`
  (`SeriesEpisodeRatingService`) for episodes; signed-out users, broadcasts, unreleased episodes,
  and already-rated titles/episodes are never prompted. Dark scenes give single credit-like
  frames, hence the run length / verification probe; a cross-origin video without CORS leaves
  detection off. Tests: `tests/playerSkipSegments.test.cjs`, `tests/playerInPlayerRatingAndEmbeds.test.cjs`.
- «Запомнить выбор»: `watchPrefs_<kinopoiskId>.rememberOff` (`WatchPreferences.remembers`,
  `patch({ remember })`); while off, dub and quality are neither applied nor written, old ones
  stay. The frame asks with `PLAYER_SOURCE_LIST_REQUEST`, the host answers
  `PLAYER_REMEMBER_STATE`, the switch sends `PLAYER_REMEMBER_SET`.
- `answerSkipSegmentsRequest` answers «not episodic» for an `OPAQUE` source: it finds videos by
  title, and a database without a reference length would accept any video.
- `player-cleaner` keys local resume positions by the embed path in provider frames (without
  Cinemar's `/+…` segment, a token that changes on every load), by
  `token_movie` in Allplay frames (they all sit at `/`) and by `<html data-player-progress-scope>`
  on extension pages, never by the shared extension page path. Venom's `/?kp=` frames (Ex-FS)
  have no local key and resume only through the host's `RESTORE_PROGRESS`. The key includes season and
  episode and is fixed when the media's metadata loads. Videos marked
  `data-progress-owner="canonical"` (Seasonvar) are restored only by `ProgressService`.
- Dubs in provider frames: Allplay's are the hidden `data-select` menus (`translationType1` for a
  series, `translationMovie` for a film; `translationMovieType` holds a film's cuts, shown as
  «Версия»), Venom's and PlayerJS's (Cinemar, `<button>`s) are found by dub vocabulary
  (`VOICEOVER_WORDS`); names are whitespace-collapsed. The viewer's press is kept in the frame's
  `localStorage` (`movieExtension_voiceover_<title scope>`, `/?kp=` frames by their KP ID) and
  pressed again once per title and episode when the film plays and that dub exists; never in a
  broadcast, never while a host episode request is in flight. The heuristics never run on
  extension pages, whose players publish `[data-player-voiceover-source]`.
- Providers mute a film started without a click in their frame (Allplay, Venom), although the
  embedding page lets it play sound. `PlayerVolumeController` gives the saved volume back once
  the film plays; when Chrome refuses (it pauses the unmuted film) it plays on muted until the
  next click or key. Only the viewer mutes (`userMuted`): a provider's mute or 0 is never
  written to `movieExtension_videoVolume`, arrow keys start from `current()`, and a live
  broadcast keeps its muted start (`canRestoreSound`).

### Sources and lifecycle

- Parse provider pages with `this.parseHtmlDocument(html)` (`BaseParserService`), not a bare
  `DOMParser`: it drops `on*=` attributes first. Chrome logs every inline handler as two CSP
  violations while DOMParser reads a page (nothing runs), and KinoGo, Ex-FS and Seasonvar pages
  filled the extension's error list with hundreds of them per movie page.
- Never rewrite the `User-Agent` of provider or CDN requests. Alloha's stream CDN
  (`userplay.live`, `play-revers.live`, `reserve-stream.com`, links from
  `<frame host>/bnsi/movies/<id>`, also behind KinoGo's and Ex-FS's Allplay frames) does not
  care about the Chrome version: on 2026-12-01 one manifest answered 200 to Chrome 140, 150,
  156, 158, 160, Edge and Firefox strings and 403 to exactly `Chrome/157.0.0.0` and
  `Chrome/158.0.8127.38`, the two strings a session rule of ours (5080, removed) had been
  sending that day; `Chrome/158.0.0.0`, refused in the morning (the reason for that rule),
  passed again in the evening. So it refuses single User-Agent strings for a while (per
  address, it seems; what sets it off is not established), and a rewrite only moves the
  viewer onto a string that gets refused next: with the rule every Alloha and KinoGo film
  failed, without it they play. It does need the `Origin` the link was issued to (the
  frame's own). When every Allplay mirror returns 403 and wraps around, `provider-ad-guard.js`
  (`watchAllplayForbiddenLoop`) stops playback and dispatches `movie-extension-source-blocked` ->
  `player-cleaner` `PLAYER_SOURCE_STATE (reason: cdn-forbidden)` so `WatchEntryPage` fails over
  immediately and `PlayerSources.silenceDeadPlayerFrame` removes the looping iframe on terminal
  failure; that is the whole answer to a refusal. `provider-ad-guard.js`
  (`watchAllplaySeekRecovery`) also nudges `hls.startLoad` at 4 s and `hls.recoverMediaError()`
  at 9 s when an Allplay video stalls after a seek. `BaseParserService.renderPlayer` and
  `PlayerSources.getSourceProbeJob` skip known-failed `.ws` balancer embeds
  (`BalancerDomains.isKnownFailedUrl`) and session-failed embed hosts
  (`BaseParserService.noteFailedEmbedHost` / `isEmbedHostFailed`, 3 min TTL, set on Alloha `5xx`,
  in-frame `provider-http-error` `5xx`, and `cdn-forbidden`, cleared by `restartWatchSearch()`).
  `player-cleaner` detects static HTTP `5xx` gateway errors (`500`/`502`/`503`/`504`/`520`–`526`)
  and `404`/`410`/`422` stubs (leaving challenge pages and mounted videos alone) and posts
  `PLAYER_SOURCE_STATE (reason: provider-http-error)` at 750 ms / 1800 ms so `WatchEntryPage` fails
  over immediately and `PlayerSources.silenceDeadPlayerFrame` removes the dead iframe.
  `KinogoParser` demotes mirrors whose embeds fail (`demoteMirror`, 10 min session cooldown) and
  proactively switches from a mirror whose embeds are all unhealthy to an independent mirror
  (`kinogo.film` → `cinemar.cc`); test: `tests/playerHttpErrorAndSpof.test.cjs`. `getVideoSources`
  starts an absolute page URL on its own origin, since independent mirrors have their own paths;
  only a bare path starts on the saved active mirror (`tests/kinogoVerificationReport.js`). To find the cause
  of a 403, vary one thing at a time on one fresh manifest address fetched from Node (`User-Agent`,
  `Origin`), including strings never used before, and keep it to a few requests: two «fixes» were
  built on a single passing string.
- `getPlayerType()` is a preference, not a filter. Sources stay in `WatchSourcePolicy` order, deduplicated
  by URL, with shared in-flight discovery. `getVideoSources()` accepts absolute HTTP(S) URLs only;
  title resolution happens earlier, in `parser.search()`.
- Selection requests carry monotonic IDs and only the latest may commit. Movie Details keeps one
  parser-player registry per film and disposes it when the film changes; one player is active in
  the DOM, and orphan `player-preload-*` containers are purged.
- `PlayerSourceLifecycle` owns the loading, ready, error and unavailable UI for every flow. After
  its timeout (5 s) a late load still reports `ready`, so the 5 s grace fallback
  (`scheduleTimeoutFallback`, which then counts `resolveFail` `stalled`) never replaces a source
  that plays; during the grace an automatic run shows «Источник не отвечает. Пробуем «X»…»
  (`busy`, no buttons) instead of the error card. Chrome loads no media for a hidden page that
  has played nothing, so the lifecycle timeouts do not run while the page is hidden.
- Watch start: `resolveWatchSource` starts as soon as no pending source could outrank the best one
  found, at most 2.5 s after the first source is found and 10 s in all. With the availability
  check already running, a cold `handleWatchClick` does not also wait for
  `startProgressiveSourceDiscovery().firstSources` (it fills the list in the background), and
  `probeOne` asks both titles at once. No source ends in `showNoWatchSource`, never in a
  spinner: film or series text, or «Источники не ответили…» when `navigator.onLine` is false or
  every probe threw or timed out (`sourceProbeAllFailed`); its «Повторить» is
  `restartWatchSearch()` (caches, probe and failed set cleared). VidSrc was removed on
  2026-11-27; a `vidsrc:` source saved before that starts nothing. A cold `handleWatchClick`
  releases the first source that is safe by parser priority and lets slower providers finish in
  the background; a lower-priority result never overrides an explicit choice. Provider frames
  fetch nothing until the host sends `PLAYER_START` (on `PLAYER_READY`, outside broadcasts and
  watch rooms).
- A loaded frame is not a working source. For `PARTIAL` adapters (KinoGo, Ex-FS, Collaps,
  Alloha) `PlayerMetrics` counts `resolveOk` only on the frame's `PLAYER_PLAYBACK_STARTED`
  (the content video advanced 1 s, duration not under 90 s), and `armPlaybackConfirmation`
  gives up a source with `no-playback` after the provider's own limit
  (`WatchSourcePolicy.startLimitFor`: p95 of its start ×1.5 within 12–20 s, 15 s without three
  measured starts; frames record their start as approximate TTFF) from the frame's load or,
  restarting the clock, `PLAYER_START`: a frame showing only a notice builds no video and never
  sends `PLAYER_READY`, so the start alone would leave it unwatched (paused while hidden, at
  least 15 s after a click in the frame; `PLAYER_START_PROGRESS`, an advert or the film
  buffering while it tries to play, keeps 10 s left up to 120 s); a later start puts it back to
  `ready`. The watch is keyed by `season:episode`: another episode in the same frame is
  confirmed afresh, and failing that the run moves on with the same episode. After a confirmed
  start the frame reports `PLAYER_PLAYBACK_FAILED` (`media-error`, `source-emptied` from the
  cleaner; `playback-stalled`, see below), accepted once per start; the page puts its position
  into `initialTimestamp` and the run moves on. The cleaner also reports a region or country
  notice as `region-blocked`. `OPAQUE` frames keep their load event as the signal.
  `WatchSourcePolicy.select()` lets a remembered source (`preference`, `last`) win only while
  its health is not below 0.3; room and explicit choices always win. `lastSource` is saved only
  for a viewer's pick or a confirmed start (`rememberStartedWatchSource`), never per attempt.
- The automatic run (`handleWatchSourceFailure`) switches only to sources that report their
  start (`isReportingWatchSource`: `PARTIAL`, `RELIABLE`); when only silent ones are left
  (Veoveo, Rutube, YouTube, address sources) it ends in one summary, «Ни один источник не
  запустился», offering them by name, the torrent where it plays, and `restartWatchSearch()`;
  `setPlayerSourceState` then draws no card of its own over it or over a switch in progress. A
  failure reported while the run is switching is queued (`run.pendingFailure`) and handled
  after the switch. Failures are kept per title for the page session (`watchFailedSources`):
  «Попробовать другой источник» skips them, a later confirmed start clears one.
- Order of sources: `WatchSourcePolicy.ORDER` holds a best-first list per kind of title
  (`film`, `series`, `anime`; an anime film counts as anime), taken from the live check of
  2026-11-30. `rank()` sorts by it: Veoveo always last, then sources known bad for this viewer
  (health below 0.3) behind the rest, then the list, then health. Then picture: a source that
  played a clearly better picture of this title (`SourceQualityMemory`, see «HLS and native
  video»; ≥700p and ≥1.4× the other, both capped at 1080p) moves just ahead of the first worse
  one, never past Veoveo or into the known-bad group; an unmeasured source keeps its place. In
  `select()` the automatic `last` source gives way to such a source; `preference`, room and
  explicit choices do not. The source buttons use the
  same list (`orderProviders()` in `populateSourceSelector`, without the picture rule); the registry order in
  `parser-init.js` only places providers the list does not name. Change the list, not the
  registry, when a source gets better or worse.
- Parser caches never store an empty source, episode or season list as a success. Do not add an
  HTTP preflight before mounting cached embeds: stale ones recover through the lifecycle and
  `forceResearchSources()`. `ParserRegistry.searchAll()` callback options (`onResult`) never
  reach a provider's `search()`. Seasonvar preloads go through `cachedSearch()` and its bounded
  caches, so overlapping work makes one physical request; it resolves the page of the selected
  season (`effectiveSeasonUrl`) and publishes `SEASONVAR_PLAYBACK_STATE` instead of the cleaner
  reading its DOM. KinoGo must not substitute a trailer for a missing film.
- Search outcomes (`cachedSearch`): `null` from `search()` is "no such title" and is cached
  3 min (`PARSER_SEARCH_MISS_TTL_MS`, not while `accessRequired`); a thrown error is a broken
  provider, never cached, and written to `PlayerMetrics` as `searchFail` with a reason
  (`classifySearchFailure`: http/timeout/network/markup/parse/token; access checks are not
  failures), at most once per parser per 10 min. Parsers must throw, not return `null`, on a
  failed request or a page they no longer read (Seasonvar rethrows, KinoGo throws when every
  mirror failed, Ex-FS throws `markup` on a first page without DLE markup). `WatchSourcePolicy`
  health counts `searchFail` as a failed attempt. Every Movie Details caller passes the same
  search options (`mediaType`, `kinopoiskId`, `seasonNumber`, `altName`; `searchBestMatch` where
  a parser has it) so they share one entry.
- Parsers with `persistentSearchTTL` (Ex-FS, AnimeGo, Seasonvar, HDRezka: 12 h) keep found pages
  in `chrome.storage.local` `parserSearchCacheV1:<id>` (newest 150, keyed by the search cache
  key), only plain labels and the page address (`toStoredSearchResult`: no token, signature or
  expiry parameters); a stored result is used only before `clearCache()` on that page, and a
  miss after it forgets the entry. KinoGo and the Kinopoisk-ID balancers never persist (mirror
  and token addresses).
- Balancer domains: the Venom balancer behind KinoGo and Ex-FS moves between domains, and a domain
  it left answers 422. `BalancerDomains` rewrites addresses, follows its `actualize.js` and
  registers the manifest's frame scripts for a domain the manifest does not name
  (`attachFrameScripts`, before the address is used). Host permissions and the static Referer rules
  cover the `.ws` zone; outside it the rules are dynamic (IDs 5200-5299) and access is asked by a
  click. A domain named in the manifest must not be registered as well: the cleaner would run twice.
  The domain is also learned from where a site loads the script (`noteScript`) and from a printed
  address (`adopt`, only when that page names its own host and VenomPlayer). `actualize.js` can
  name a domain that already answers 422 (corevia.ws on 2026-11-30, while nextembed.ws from its own
  list played): its list is what it rewrites, not what is dead. A 422 marks the domain `failed`
  (12 h, stored); `recover` (embed check, Collaps) reads the script again and, if it still names a
  failed domain, asks the same path of at most five `.ws` domains, hosts the sites printed
  (`noteHost`, `learned`) first; the first VenomPlayer page for its own host becomes current.
  A failed domain is never taken back from the script, nothing is rewritten onto it, and while the
  current one is failed a printed address on another known domain is kept and adopted. Every
  balancer frame greets the page (`PLAYER_FRAME_HELLO`); silence remounts it once, then the next
  source takes over.
- Sources asked by Kinopoisk ID: `KpBalancerParser` registers `collaps` (the same Venom balancer,
  `/embed/kp/<id>`, no token), `alloha` and `veoveo`; `KpBalancerAdapter` serves all three. The ID
  reaches a parser as `options.kinopoiskId` from every Movie Details search, their search cache is
  keyed by it (`getSearchCacheKey`), and a name never stands in for it. Collaps and Alloha open
  the frames Ex-FS and KinoGo open (native bridge, `PARTIAL`); Veoveo's frame has no extension
  scripts and plays its own adverts (`OPAQUE`, ranked after the other sources). Alloha answers
  only a request that names a site, so its Referer rule (109) also covers the page's own
  `xmlhttprequest`, and its frame address is rebuilt around the film's `token_movie`, which the
  cleaner keys resume positions by. Like every Allplay frame it is opened on the episode by its
  address (see «Native provider frames»), and its adapter declines any other episode in place,
  even in a frame whose address names none. Alloha's and Veoveo's partner tokens
  are built in and kept in storage (`kpBalancerAccessV1`); `KpBalancerAccess.ask()` renews them
  from the aggregator's list (`p.linkpp.ink/api/players`) only after a balancer's 404 (Veoveo:
  200 with an empty page, its answer to a refused token; still refused → `searchFail: token`),
  at most once a day, and takes only hosts the manifest already covers. That aggregator's network
  (kinopoisk.cx, troutcdn, linkpp) blocks an address for about half an hour after one request
  that does not look like a browser's: never reach it from a test, a script or a server.
- Provider players never adapt: `provider-ad-guard.js` makes Venom start at its highest quality,
  seeds Allplay's saved one, puts Cinemar's PlayerJS (page `Hls`, hooked on `attachMedia` above
  the preview bridge's accessor) on its highest level, disables WebRTC, and lowers a step on
  stalls (its `watchStalls`, the same ladder as `HlsPlaybackFactory.watchStalls`; Venom's film
  counts also inside the cleaner's `.native-player-wrapper`, outside Venom's container). At the
  lowest or a chosen quality a lasting stall dispatches `movie-extension-playback-stalled` on the
  document; `player-cleaner` answers it with `PLAYER_PLAYBACK_FAILED` (`playback-stalled`, once
  per start), and the page continues on the next source. A quality the viewer pressed (Venom's own key, `movieExtension_qualityChosen` for
  Allplay, `movieExtension_qualityHeight` for PlayerJS, `qualityChosen` in WatchPreferences) is
  never changed, and an automatic choice is never saved as one.
- Venom names audio tracks from `source.audio.names` by position only, and some balancer lists
  belong to another release («Мстители», KP 263531). `alignAudioNamesWithTracks` reads the track
  languages from `source.hls` (`LANGUAGE`, else the `NAME` prefix) and, only on two or more
  conflicts with at least two tagged languages, rewrites that same array in place (Venom and its
  renewals keep the reference); a list built before the manifest arrived is rebuilt. Lengths must
  match. DASH `lang` values are positional (`ru0`…) and say nothing. Allplay (Alloha) serves one
  stream per dub, so a mislabelled dub there cannot be corrected.
- Provider embedding: the iframe itself is `no-referrer`, so the DOM never sees the extension
  URL, and `provider-embed-rules.json` restores the source site's Referer only for
  extension-initiated subframes marked `movieExtensionSite`. Without it providers substitute
  media and decoding fails while the timeline still moves, so verify real frames before and after
  seeking. `provider-ad-guard.js` (MAIN world) isolates ads without touching formats, playlists or
  time. `player-cleaner` adopts Venom's original video element and never copies another video's
  URL into it.
- `player-cleaner` observes only the active player subtree, owns only the nodes it marks and
  disposes its global listeners on reset. Its messages must match the active frame, origin and
  source request token.

### HLS and native video

- Extension-owned `<video>` elements create hls.js only through `HlsPlaybackFactory`, whose
  `DEFAULT_HLS_CONFIG` holds the quality and buffer defaults; do not set them per call site. Quality
  is not capped to the player's size; `watchStalls` steps down where qualities are separate streams.
  It is a ladder after the first frame: a step down (`onPersistent`) on two 2.5 s stops in 2 min,
  one 8 s stop or 15 s stopped in the window; once that returns `false` (lowest or chosen quality,
  or no ladder: the shared HLS mount, Seasonvar), one stop of 20 s from its start or the last step
  or 20 s stopped in 2 min calls `onStuck` once, and the parser fails the stream
  (`_handleStreamFailure`, HDRezka `HDREZKA_PLAYBACK_STALLED`) so the page moves on at the same
  moment. The viewer's pause, seeks and a hidden page never count. A watcher rebuilt for a lower
  quality of the same film passes `started: true`; AnimeGo's ladder replaces the shared mount's
  watcher (`_movieExtensionStopStallWatch`).
- `SourceQualityMemory` (`chrome.storage.local` `sourceQualityV1`, at most 200 entries, 30 days)
  keeps per title (Kinopoisk ID; a series as a whole) and provider the highest height that played
  after 20 s of plain watching (width × 9/16 for wide films, snapped within ±12 px to standard
  rungs `[144..4320]` on both write and read so 3841×1608 reports `2160p`, never `2161p`).
  Provider frames report it with `PLAYER_PLAYBACK_QUALITY { height }` from `player-cleaner`;
  extension-owned videos are watched in `observePlayerMetrics`. It never leaves the computer.
  Redirects are refused except for pieces inside a host in `UrlPolicy.REDIRECTING_HOSTS`.
  Provider streams use the `bounded` policy (expired 401/403/404/410 manifests fail at once and
  `BaseParserService` swaps in the next compatible source); torrents use `persistent`. A handled
  failure never dispatches `extension-hls-fatal`.
- `UrlPolicy` and `HlsPolicyLoader` load before the factory, and no unmanaged HLS runs on extension
  pages. `networkProfile: 'local'` needs the current torrent session and its `localManifestUrl`.
  HDRezka has its own `hdrezka` profile (CDN hosts under `stream.voidboost.one`); its signed URLs
  stay in memory, cached descriptors hold only the public film page, and access challenges need
  the user's open-site or retry action. Only the HDRezka homepage loses its X-Frame-Options, and
  only for extension-initiated subframes; a temporary background tab is shared and closed after
  1.5 idle seconds, while tabs the user opened or focused are left alone.
- There is one quality selector, in the `player-cleaner` settings menu: labels come from
  `level.height`, «Автоматически» restores adaptive bitrate, and quality never syncs through a
  watch room. In provider frames it lists Allplay's hidden `[data-allplay="quality"]` buttons
  (no automatic mode), PlayerJS's levels through the guard's hidden `[data-player-quality-source]`
  list, and Venom's DOM rungs renamed by the real heights the guard publishes in
  `<html data-movie-extension-quality-heights>` (only when rungs and heights pair up). With
  nothing to choose (Allplay shows no quality buttons when its master playlist has one stream,
  e.g. «Подержанные автомобили», KP 7118: 592×320 only, on Alloha and KinoGo alike) the section
  names the playing height (`playingQualityLabel`: «320p — другого источник не даёт»), not
  «Авто». One dub in `translationMovie` is likewise the provider's own list. Rutube prefers its direct HLS; `RutubeWatchRoomBridge` is used only when the parser
  falls back to the iframe, and rooms store only the public `videoId`.
- Movie Details marks the torrent `<video>` with `data-player-provider="torrent"` and exposes its
  hls.js as `_movieExtensionHls`; `player-cleaner` mounts one wrapper around that same element and
  keeps autoplay behind Movie Details' buffer gate.
- Buffer kept across seeks: the extension's own hls.js keeps 300 s behind
  (`DEFAULT_HLS_CONFIG.backBufferLength`). Venom (`player-venom`: Collaps, KinoGo, Ex-FS) plays
  through dash.js 3, which on every seek removes all but the fragment being played, within a
  millisecond and before `seeking` fires. In provider frames `provider-buffer-keeper.js` (MAIN,
  `document_start`, only frames the extension embeds, excluding Allplay hosts
  `stravers.live`/`stloadi.live`/`allarknow.online` where hls.js owns its own 4K MSE buffer) wraps
  `SourceBuffer.prototype.remove`: it keeps 300 s behind and, for 2.5 s after a seek or while
  `media.seeking`, what is loaded ahead. `PlayerGhostPreview` also listens to active-video
  `seeking` to abort in-flight background thumbnail/credits work for 8 s and paces remote-frame
  background fills at 1.5 s so preview HLS never contends with main seeks. A kept removal still
  runs natively on a moment that holds no data, so `updating` and the update events stay real. A
  removal across the playing moment always passes (quality change; holding it back restarted
  Venom's frame), and after a `QuotaExceededError` every removal passes for 30 s. The player still
  believes the data gone and loads it again over what is there. `player-cleaner`'s loader waits
  800 ms when a jump lands inside `video.buffered` (`Timeline.isBuffered`). Checks:
  `node tests/providerBufferKeeper.test.cjs`, `node tests/playerSeekLoader.test.cjs`, live
  `node tests/live/player-seek.cjs`.
- Venom's engine follows the viewer (`switchEngineBySeeking` in `provider-ad-guard.js`): DASH
  (1080p on the Collaps/KinoGo/Ex-FS balancer) while watching; three seeks within 5 s switch to
  HLS (720p there, but hls.js keeps what it loaded); two minutes without a seek, or the viewer's
  pause at least 20 s after the last seek, switch back. The switch is Venom's own internal
  `renew` (`_fallFrom` drops DASH; `ignoreUrlTime` so the asked time wins), reached through the
  internal player that `make()`'s facade hands to listeners as `this`. Venom's HLS loads nothing
  until `play()`, and its module load undoes an early one, so play is retried for 20 s. Seeks
  count only from 3 s after the film plays (Venom's resume and the move to the asked time are
  not the viewer's). A new episode resets to DASH. `<html data-movie-extension-engine>` shows
  the engine. Check: `node tests/venomEngineSwitch.test.cjs`.
- Hover previews (`GhostPlayer`) never show a frame of another moment in place of the one asked
  for; keyed frames persist in IndexedDB `movieExtensionPreviewFrames` on extension pages and stay
  in memory in provider frames. Check with `node tests/playerHoverPreview.test.cjs`.
  Provider frames get no hls.js at load: `player-cleaner` passes `loadHls`, which imports the
  web-accessible `src/shared/lib/hls.min.js` into the isolated world the first time an HLS
  preview is asked for (hover or background fill); only the request still current then opens it.
- `SourceHealthReport.js` (Movie Details) sends once a day, signed in, yesterday's
  `PlayerMetrics.dayCounters()` summarized per provider (`ok`, `fail`, `searchFail`, `fallback`,
  top reasons) and the version to `sourceHealthReports/{day}_{random}`: no user, film, title or
  address. The rules accept only that shape from approved users, nothing can be updated, and
  only admins read it (admin «Firestore» pane, «Здоровье источников за 7 дней»). Keep the
  provider list in the rules and `SourceHealthReport.PROVIDERS` the same.
- Subtitle appearance (`movieExtensionSubtitleAppearanceV1`) is local only and never changes track
  selection or room state. YouTube trailers play through the HTTPS wrapper
  `public/player/embed.html` on Firebase Hosting, which avoids embed errors 150/153.

### Ambient light

- `src/pages/movie-details/PlayerAmbientLight.js` owns the light behind the player dialog and
  its setting (`movieExtension_ambientLight` in `chrome.storage.local`, on by default, never in
  a watch room). It takes the picture from the first path that works: a `<video>` in
  `#videoContainer` is drawn directly (drawing never reads pixels, so another site's file
  without CORS is fine); a provider frame's `player-cleaner` sends 48x27 pixels
  (`PLAYER_AMBIENT_FRAME`) while the page keeps asking (`PLAYER_AMBIENT_START`, a 6 s lease,
  so a frame stops by itself); otherwise `chrome.tabs.captureVisibleTab`, cropped to the
  video, which Chrome allows only with the literal `<all_urls>` (optional; asked when «Вкл» is
  chosen while the menu says «Нужен доступ», never for a frame that sends its own pixels).
  Host permissions such as `*://*/*` and `tabCapture` do not satisfy it.
- Frame messages count only from the current iframe's window and origin with its
  `requestId`. «Подсветка» in a frame's menu posts `PLAYER_AMBIENT_SET`; the click activates
  the page as well, so `chrome.permissions.request` works from that message. Frames whose
  video is protected or nested out of the cleaner's reach answer `PLAYER_AMBIENT_UNAVAILABLE`
  or nothing, and the light falls back to capture or says «Нужен доступ».
- It stops when the dialog is hidden or minimized, the tab is hidden, in full screen and in
  picture-in-picture; a new source starts dark. Capture is off inside another page (Live's
  frame), where a tab capture would be cropped wrongly. Checks:
  `node tests/playerAmbientLightBrowser.test.cjs`, `tests/e2e/specs/player-ambient.spec.cjs`,
  and on real providers `tests/e2e/player/ambient.spec.cjs`.

### Torrents and the local MediaPlayer

- `MediaPlayerService.js` is the only client of the optional local MediaPlayer. Pair through
  `com.movielist.mediaplayer` and keep only the device token; pass opaque short-lived `sourceId`
  values; revoke sessions when the player is destroyed; never delete a durable download on page
  close or on a setup change; never expose Jackett credentials, torrent locators or remote
  provider URLs to the extension. Retention belongs to the service (`/api/settings`), not to
  Chrome storage.
- Setup gate: enabling needs the Native Host's installation check (`detect_installation`, or
  `select_install_folder` and `verify_installation`) and `/api/capabilities` ready for torrent
  movies; failed readiness never enables torrent playback. The torrent picker also needs a TMDB
  identity. `mediaplayer:torrent` goes through `changeVideoSource` to the picker, never as a URL,
  and play/pause reuses the mounted video.
- A torrent that is still downloading is a growing EVENT playlist, which hls.js treats as live, so
  the player passes `startPosition: 0` and a retry before the first frame restarts at that
  position (`tests/torrentHlsStartBrowser.test.cjs`). Download progress and HLS-ready duration are
  separate, and 100% downloaded does not mean playable. Never claim AV1 without MediaSource
  detection. File and TV playback need `playback.fileSelection` and `torrents.television`; file IDs
  are stored per download, and an ambiguous episode is never guessed.
- Transport health is separate from download state: an outage never resets a download, shows the
  last progress as stale and hides rate, peer and ETA figures; each poller has one token-guarded
  back-off owner.
- `TorrentSourcePanel.syncTorrentVideoTimeline` publishes `video._mediaTimeline`, and
  `PlayerMediaControls.Timeline.describe` is its only reader
  (`node tests/torrentTimelineBrowser.test.cjs`). Panel layout:
  `node tests/torrentModalLayout.test.cjs`.
- Torrent in «Кинозал»: `#torrentSourcePanel` lives in `#playerStage` over the picture (picks
  screen, then «Все раздачи» with filters). `closeTorrentPicker` cancels the request and
  monitoring, so once the video plays the panel only gets `.is-collapsed`; the torrent button
  expands it again. «Скачано N%» (`#torrentDownloadPillGroup`, `syncTorrentDownloadPill`) shows
  only while `torrentPlaybackVideo` is connected. The hero «Скачать» square (`syncHeroDownloadButton`;
  its text is only the quality, «4K», and «Скачать в 4K» lives in its title and aria-label) runs one background search after MediaPlayer readiness that never
  touches the picker's state and is dropped for another film or a picker search.
  Disk size and free space come only from MediaPlayer 0.1.9+ (`/api/settings`
  `storage.totalBytes`/`freeBytes`; `chrome.system.storage` free space is dev-channel only);
  without them the Downloads bar shows the downloads alone. «Скачать на потом» calls
  `MediaPlayerService.startDownload` (`POST /api/downloads`) when `capabilities.downloads.start`
  is true, else opens a playback session and revokes it at once. «хранится ещё N дней» counts
  the retention days from a record's `lastAccessedAt`.
- The Downloads page (`src/pages/downloads/`) keeps its DOM-free rules in
  `DownloadsLibraryModel.js`. «Смотреть» never plays there: it opens Movie Details with the
  `torrentDownload` parameters, and a torrent request is stale only for another `kinopoiskId` or
  a newer request.

## Pages

### Movie Details

- `movie-details.js` keeps the controller: constructor and bootstrap, broadcast lock, home-route
  resolution, `loadMovieById`, page generation, the modal stack, the hero and metadata render,
  enrichment orchestration, provider ratings, personal state and toolbar actions, announce, and
  every static member. Method groups live in installer files: `RelatedTitles.js` (the history
  section and «Похожие»), `CreditsAndVideos.js` (cast and crew, actors/awards/facts tabs,
  frames, trailers, soundtrack), `SeasonsBrowser.js` (seasons tab, progress, episode ratings),
  `EpisodeNavigation.js` (player arrows, episode picker), `WatchActions.js` (watch and episode
  play, resume, hero watch buttons), `PlayerSources.js` (discovery, selector, switching, parser
  load), `PlayerHost.js` (modal, frame messages, skip segments, registry, mount). Companions:
  `TorrentSourcePanel.js`, `WatchRoomPanel.js`, `WatchEntryPage.js`, `MetaRenderer.js`,
  `UserRatingsPanel.js`.
- Hero actions under the poster are at most two rows in a 250px column: `.hero-watch-split`
  («Смотреть» and the joined «Скачать» square, one primary surface that does not lift on hover)
  with «С начала» under it, then `.hero-secondary-actions` («Оценить» and the admin-only
  icon square «Анонсировать», which `patchAdminControl` inserts there). A resume label beside
  the square drops its ▶ (CSS `:has`), since «Продолжить с 1:12:30» needs the whole width;
  `.watch-movie-progress` draws the position along the button. Check new labels at 250px.
- Installer rule: a classic `<script defer>` before the `movie-details.js` module, an IIFE with
  `class MovieDetails<Name>Methods` and `installMovieDetails<Name>(targetClass, getDeps)` that
  copies descriptors and throws on a name clash. Module bindings reach it only through the
  installer: the class itself (statics), helpers through a getter read at call time
  (`createAppError`), values copied at install (`MEDIA_PLAYER_TORRENT_SOURCE`, hence declared
  above the installers); `i18n` is the global. A missed binding is a runtime ReferenceError no
  text test catches. The split groups install before the companions, because
  `WatchEntryPage.js` wraps `handleWatchClick` and `Object.assign`s its methods.
- Tests read the manager through `tests/helpers/movieDetailsSource.cjs`: a new manager file goes
  into `MANAGER_FILES` in HTML load order, and VM or browser harnesses
  (`tests/hdrezkaProviderBrowser.cjs`) load those files before `movie-details.js`.
- The page generation advances only for another film or an unload, and every async write proves
  it first. Base metadata renders with neutral personal controls; personal reads start early and
  each patches its own region (`Promise.allSettled`).
- Before auth resolves, only browser-local metadata may render
  (`getCachedMovie(id, { localOnly: true })`); KP/TMDB aggregation, player preload, personal reads
  and admin controls wait for auth. Auth gets up to 15 s, and an unresolved auth is a retryable
  connection error, not a guest session. Metadata loads have a 25 s deadline.
- Dialogs use `role="dialog"`, `aria-modal="true"` and an accessible name, share one focus
  lifecycle and close topmost first on Escape; the episode picker stays a non-modal popover.
  The shared rating dialog handles its own Escape and Tab and is the 'rating' layer of the page
  stack (`isRatingDialogOpen()`), so the player underneath never takes them.
- The cast is one `#actorsGrid` (three full rows collapsed) of up to 150 actors (`MAX_CAST`);
  series take TMDB's `aggregate_credits`. Raise `MediaAggregatorService.CAST_SCHEMA_VERSION` when
  the cast's shape changes. The poster rail shows KP and IMDb tiles, which hold their place from
  the first paint; TMDB sits in the metadata grid. Actor ages (`ActorAgeService`) load in batches
  only when the tab opens, never as per-actor requests or person pages.
- Seasons: resume lives in `ProgressService` (`watching_progress_{movieId}`) and completed history
  in `EpisodeHistoryService` (`episode_history_v1_{movieId}`). Unreleased episodes are left out of
  completion counts, earlier episodes are never inferred as watched, and later hydration keeps an
  explicit user selection. The tab lists only released seasons; a dated future episode stays in
  its season's list, muted (`.is-upcoming`, «Выйдет …»), and out of the counts.
- Episode links: `?movieId=X&autoplay=true&season=S&episode=E` (Bookmarks «Продолжить», the
  Calendar) plays that episode through `handleEpisodePlay` (`WatchActions.episodeRouteFrom`,
  `playEpisodeRoute`), resuming only when the saved progress is that episode and unfinished. A
  film, malformed numbers or an episode the loaded catalogue lacks fall back to plain «Смотреть».
  This is not the broadcast lock (`configureBroadcastEpisode`, embedded «Эфир» only).
- Trailers: TMDB structured videos first, then Kinopoisk's, and the scraper only as an async
  fallback. TMDB details ask `include_video_language` = own language, `en`, `null`
  (`TMDBService.videoLanguages`); without it TMDB returns only videos in `language`. «Видео и
  кадры» lists TMDB `videos` and Kinopoisk `trailers` (YouTube only,
  `KinopoiskService.normalizeTrailers`) together, and stills as Kinopoisk's (up to 60, `limit`)
  then TMDB `stills` (backdrops without lettering, `normalizeStills`). Raise
  `MediaAggregatorService.MEDIA_SCHEMA_VERSION` when those fields change. Recommendations: one Kinopoisk `/like/` parse first and TMDB recommendations when it
  yields fewer than four; at least four cards. Franchise parts are batch-mapped once and never
  enter the unmapped queue. Comment links open the trailer dialog only for verified YouTube URLs
  (`Utils.extractYouTubeVideoInfo()`).
- Related rails (history, «Видео и кадры», «Похожие») share the `md-rail-*` classes and
  variables at the top of their block in `movie-details.css`; the rail's padding is room for the
  hover lift and focus ring, so don't zero it. Prev/next buttons come from `renderRailNav()`
  (`data-action="scroll-rail"`, `aria-controls`) and stay `hidden` until `syncRailNavs()` sees
  overflow; call `scheduleRailNavSync()` after changing a rail's cards. `.md-rail-img` fades in
  through `Utils.bindImageReveal` on the details container. Frame tiles load `previewUrl` (TMDB
  `/original/` → `w780`); `data-frame-url`, `displayFrames[].url` and the lightbox keep the
  original. The lightbox list is `mediaFrameUrls` of the section last rendered and the clicked
  tile is found by its URL: `selectedMovie` may be another object than the one a patch rendered. History patches compare `data-history-key`, not live markup.
  «Трейлеры» and «Кадры» panels share one cell of `.md-media-stack`: the closed panel is
  `hidden` but laid out (`visibility: hidden`), so the section keeps the taller panel's height;
  don't go back to `display: none`. The trailers panel lists every video (no cap): the side
  column (`.md-media-side`) takes no height of its own, its list scrolls inside the main
  trailer's height and keeps padding for the hover lift; the shared scrollbar is not restyled.
  The section is rendered inside `.movie-detail-description`, whose `p` rule (32px margin, body
  text size) outranks a single class: use `div`/`span` for text inside the section, not `p`.
- `ImageLightbox` (shared): pictures sit in `#shared-image-lightbox-stage`, a fixed 16:9 stage;
  the `<img>` has `pointer-events: none`, so the stage takes clicks — its halves page, it never
  closes. Only a click whose target is the overlay itself, the close button or Esc closes.
- «<Франшиза> — вся история» (`#movieHistorySection`) is one rail for the TMDB collection parts and
  Kinopoisk `sequelsAndPrequels`, merged by stable IDs only (never titles) and sorted by year;
  the old «Франшиза» and «Сиквелы и приквелы» sections are gone. Personal data for both rails
  comes from `readPersonalMarks()`: one `FavoriteService.getBookmarksBatch` and one
  `RatingService.getUserRatingsForMovies` per rail, null when signed out, empty on a failed read
  (never an invented mark). History marks are patched after render and cached per title in
  `historyMarks`; they do not refresh when the viewer rates something on the page.
- «Похожие» cards are `MovieCard` with `ratingBadges: 'kp'` and `personalMark`; the switch
  «Скрыть просмотренные» stores `'1'` under `movie_details_hide_watched_similar` and shows only
  when personal data was read. Sections with too little data fold through `.md-collapsible`
  (`data-collapsed`, `inert`, `aria-hidden`) and stay in the DOM; errors keep the section with a
  `.md-rail-status` retry row (`retry-franchise`, `retry-similar`).
- Announce stamp (`src/pages/movie-details/announce-stamp/`): three.js is imported only when an
  announcement plays, and `scripts/vendor-three.mjs` must collect the stage's imports. The poster
  is fetched as a credentialless CORS blob so the canvas stays untainted. Every tunable is in
  `DEFAULT_ANNOUNCE_STAMP_SETTINGS`, and the exported JPEG (at most 3 MB) is exactly what
  `SCHEDULE_ANNOUNCE` sends as `stampImage`. Tests: `npm run test:announce-stamp` and
  `tests/e2e/specs/announce-stamp.spec.cjs`.

### Home and Catalogue

- Home runs the TMDB-only path (`HomeDataController` passes `tmdbOnly: true`; the cache is
  `home_discovery_cache_v16`, per language; bump it when a card's stored fields change): no
  Kinopoisk API mapping during load. A card click
  opens the internal `resolveTmdbId` route, which finds the KP ID through the browser-context HTML
  search (`HomeMovieNavigationService`) and replaces itself with the canonical route. The older
  KP-mapped path (`CACHE_KEY`, v10) is still in `HomeCacheService`, but Home does not use it.
- Home sections are ranked by merged charts, not by one TMDB list. `HomeChartsService` owns the
  audience charts (Ex-FS front-page «Популярные» tabs: views over 90 days; Shikimori and AniList
  anime airing now, mapped to TMDB TV IDs by arm.haglund.dev); `HomePopularityRanker` is the pure
  fusion (reciprocal rank × weight × freshness, exact title + year matching); the signal lists,
  `HOME_SIGNAL_WEIGHTS`, vote floors and section rules stay in
  `HomeCacheService.refreshTmdbOnlyDiscoveryData`. Invariants:
  - every audience chart is optional: `HomeChartsService` never throws, returns its last good copy
    (`home_charts_v1_views|anime`: fresh 3 h, usable 3 days, 20 min back-off after a failure) or
    null, and the same code then ranks from TMDB's week and day lists. A chart that has not
    answered in `CHART_WAIT_MS` (4 s) is left out of that refresh. Passing `false` as the
    fourth `HomeCacheService` argument turns the charts off (Node tests get that by default: the
    class is taken from the page's global);
  - the four tabs never share a title; the hero (`featured`, films and series together) may repeat
    tab leaders. Removing hero titles from «Фильмы» left the tab without the week's hits;
  - `filler` signals (cinema listing, animation and anime catalogues) only fill free places, and
    places past `TRENDING_CHART_DEPTH` of a TMDB trending list count as filler too: evergreen
    series sit in that tail all year;
  - a chart row becomes a card only by exact normalized title plus year (±1), first among loaded
    cards, then by TMDB search (at most `CHART_MAX_SEARCHES` per refresh, answers kept in
    `home_chart_matches_v1_<language>`, a failed search writes no miss). Unreleased search results
    are dropped; never match by name alone;
  - chart requests go out with `credentials: 'omit'`. The Ex-FS chart is read from front-page
    markup with regular expressions (`parseExFsHome`); a page without the tabs counts as a
    failure, not an empty chart. arm.haglund.dev must be asked without `include` (it then returns
    null for rows of another source) and rejects a whole batch for an ID above `ARM_MAX_ID`;
  - Anime still takes nothing from trending TV (year-round long-runners); the charts' own
    two-year start limit keeps them out there. Series drop TMDB's News, Reality, Soap and Talk
    genres;
  - a cold load answers in two steps. With `onPartial`, the refresh hands over `featured`,
    `films`, `series` and `cartoons` with `pending: ['anime']` before it waits for the anime
    lists and the anime chart; the page draws them and later fills only the pending tabs
    (`renderDiscovery(…, { only })`). Anime is ranked last from what the others left, so the
    first sections must be identical in the final payload: never rank one of them from an
    anime-step list (checked in `tests/homePageAuditRound5.test.cjs`). Without `onPartial`
    every list still goes out in one batch; `pending` is never written to the cache.
- Negative Home mappings and card ratings are provisional (retried after 15 minutes; legacy ones
  without `retryAfter` are stale), and a technical search failure writes no negative. The route
  shows `KINOPOISK_NOT_FOUND` only for a search that finished without a card; one that did not
  finish keeps «Повторить».
- Same-name results (two «Надежда» within the year tolerance) are never guessed from names. With
  the card's TMDB facts (`getIdentityFacts`: countries, runtime) the search reads the full search
  page once (`skipGraphql`; GraphQL suggest has no such fields and its query text cannot change)
  and picks the single result with an agreeing fact and none disagreeing. Still no answer → the
  film page opens `HomeMatchPicker`; the choice is saved as `userChosen` in
  `home_kp_html_mapping_v5`, skips the identity check and TTL, and no automatic write replaces it.
  Search pictures are drawn after the results, so the scraper may return no `posterUrl`; the
  picker then uses `st.kp.yandex.net` posters by KP ID (`posterFallbacks`).
- Non-Russian payloads carry the Russian `searchTitle` for Kinopoisk searches and never wait for
  Russian data. The personal tier waits for auth and never shows the guest CTA while a session is
  being restored.
- Layout, top to bottom: the hero (`renderHero`: the first five `featured` cards, films or series, one shown at a
  time, picked in «Топ недели»; only `featured` cards carry `backdrop` and `description`), the
  personal tier, «Потому что вы оценили», «Популярное» (the four discovery grids are tab panels;
  hidden ones keep their cards), then the box office and community list panels. Rows are
  `.home-row`: one line that scrolls sideways, never trimmed to full rows. Posters keep both
  KP and IMDb badges (the owner wants both); the personal rows show up to
  `HOME_PERSONAL_PREVIEW_LIMIT` (14) films, more than one screen of seven.
- Hero cards stay `.featured-card`, so `MovieRatingsEnrichmentService.updateFeaturedRatings` fills
  them; card navigation treats a click anywhere inside one as «open», so «Смотреть» and «Буду
  смотреть» are handled in a capture listener on the stage that stops the event. Both resolve the
  KP ID on demand (`resolveHomeMovie`): «Смотреть» opens `movieId=…&autoplay=true` (the
  `resolveTmdbId` route drops `autoplay`), «Буду смотреть» writes through `FavoriteService`.
  It reads the bookmark first: an existing one only changes status (`updateStatus`, which keeps
  notes and the heart) and a second press restores that status; `addToFavorites` is only for a
  film with no bookmark, because its merge write blanks notes and seasons.
- The hero's «Буду смотреть» never keeps its state in the DOM: the hero is redrawn on a
  language change and outlives a sign-out. `syncHeroWatchlist` paints it from the user's
  plan-to-watch list (after a render, an auth or bookmark-revision event, and when a card gets
  its `data-movie-id`), using the card's ID or the locally verified mapping
  (`findKnownHomeMovieId`, no search). A press writes by the bookmark as it is now; what it
  changed lives in `heroWatchlistUndo` (`uid:movieId`). Removing deletes the bookmark, so one
  with a note or a heart that this page did not create goes through `ConfirmDialog`.
- Hero actions call `resolveHomeMovie` with `reportFailure`: an unfinished search is not «not
  found». «Смотреть» without an ID opens the `resolveTmdbId` route (retry, same-name picker).
- `renderDiscoveryError` writes its message into all four tab panels and hides `#home-hero`
  (`setHeroVisible`); `renderHero` and the hero placeholder show it again.
- A hero card is kept across refreshes by `heroSignature`, which adds the backdrop and the
  description length to `discoverySignature`: a card cached by an older version lacks both.
  Genre numbers are named in the interface language by
  `RecommendationService.genreNames(ids, language)`; a bookmark always stores the Russian names.
- A hidden «Популярное» panel's posters are lazy, so pointing at or focusing its tab switches
  the first eight to eager; do not preload all three hidden panels on load.
- Home saves the tab, the hero index and the scroll position in `history.state.homeView`
  (`scrollRestoration` is manual) and restores them on load: extension pages are not kept in
  the back/forward cache. The user's own input before the restore cancels the scroll.
- The New Year season is bound to Home by class names, and a rename breaks each silently:
  `seasonal/newyear/fx.js` flies Santa under `.home-hero` (the band is the hero's seasonal
  98px bottom margin in `seasonal-newyear.css`; less cuts the sleigh off) and cuts snow piles
  at the edge of a sideways-scrolling `.home-row`; `frost.js` skips `.featured-card`, or the
  hero's loading placeholder gets frost that vanishes when the film arrives; and the season's
  solid-card rule is undone for `.home-row .movie-card-component.mc-variant-search`, whose
  posters have no frame. Snow lies on Home's panels («Топ недели», «Сейчас в кино», «Выбор
  сообщества», the invitation and empty strips) because they carry `data-snow-surface`; a new
  panel needs it too.
- «Продолжить просмотр» cards are wide: `backdropUrl` and `movieLength` come from the film's copy in
  the local movie cache (`addWatchingArtwork`, no request), and the progress bar shows only when a
  length is known (`watchProgress.duration`, or a film's runtime).
- The catalogue (`src/pages/catalog/`) is TMDB-only until a click and never resolves KP IDs for a
  whole page; old `search.html?type=...` links redirect to `catalog.html?category=...`.

### Search

- The order is parser, then order, then filter, then chunk, and cards are appended only when
  complete. No per-card Firestore read or personal hydration happens before
  `resultsGrid.appendChild(fragment)`, and every later patch checks the search generation. The
  accessible loader holds the grid until cards, an empty state or an error take over. `traceId`
  stays separate from `requestKey`, the cache identity.
- Kinopoisk search accepts only a title and years: genres, countries and exclusions filter the
  titles already loaded, so the counter under filters counts those. Year bounds start empty.
- Viewer-facing searches pass results through `KinopoiskService.withoutEmptyRecords`; ID mapping and
  Admin use `searchMovies` as it is, because they must see every record.

### Person Details

- IDs are provider-namespaced (`tmdb:{id}`, `kp:{id}`); bare numeric IDs are rejected, and the
  route's provider is authoritative. The one cross-provider step is Kinopoisk enrichment of a TMDB
  person: found by a Cyrillic alias and accepted only with the same birthday
  (`PersonDetailsService.matchKinopoiskPerson`); awards are requested only after that match.
- Without that match, TMDB→KP title mapping needs title and year (±1); a title alone decides only
  when one side has no year, and a film never matches a series. Filmography mapping never enters
  the unmapped queue.
- Kinopoisk's person API lists films without poster, year, type and votes. `PersonDetailsService`
  reads them with `KinopoiskService.getFilmCardsByIds` (one request per 250) before the first
  render, waiting 2.5 s at most; `_meta.filmDetailsVersion` marks a healed DTO. Titles past 250 are
  read only when the user opens their role. Film pages are the fallback when the batch fails.
- A film without a poster has `gallery.posters.vertical: null` in its page state while
  `img.film-poster` shows a shared picture: the state decides.
- Sort key `personFilmographySortV1`; every person has the same five orders. `syncCards` updates
  cards in place: `replaceChildren` would insert every card again.
- The first role tab: TMDB's department, else the role with the votes of the Known For titles
  (`getRoleByKnownForVotes`: 70 % counts as equal, uncredited parts are excluded), else profession.
- Facts are decoded once in the data (`_meta.factsVersion`) and escaped on output; the page never
  decodes them again.
- `CharacterNameTranslator` uses Chrome's Translator API in the Russian interface only. A
  `downloadable` model starts on a later `click` or `keyup`, because starting the download needs
  and consumes user activation.
- Awards (`AwardsParsingService`, `AwardsList`): a category link counts only inside its own
  ceremony, and the ceremony page (about 2 MB) loads only when its card scrolls into view.

### News page

- `src/pages/news/` draws only; reading, caching and filtering stay in `NewsFeedService` (the
  page never calls `collection()`). Quick filters (section tabs, «Моё», type chips) pass to
  `filterNewsItems` as `quick`, and the search filters its result on the page (`matchesSearch`,
  loaded days only); none of them changes saved settings. Saved settings have one place, the
  side panel; the item menu and the fold of «Главное» also save at once, through `updateSettings`.
- One column, no left column and no «Вид» popover (both removed 2026-12-05; do not bring a
  second settings surface back). `settings.view.textSize`/`spacing` become `data-size`/
  `data-spacing` on `#newsPage` and CSS variables in `news.css`; `images` (all/top/none, «top» =
  `visibleOutletCount >= 2`) and `summary` are applied when items are drawn.
- An open item is `.news-open[data-action="collapse-area"]`: a press anywhere but `KEEPS_OPEN`
  (links, buttons, video, the menu, outlets, the title chip) closes it, unless text is selected;
  Esc closes the current or last opened one. Its bar is `position: sticky; top: 60px` (the
  navigation's height), which needs `body:has(> .news)` to stop being a scroll box
  (`overflow-x: clip`): `common.css` gives `body` `overflow-x: hidden`. The theme greys every `<p>` (`.light-theme p`), so the article's blocks take `color: inherit` with a heavier selector.
- Cards carry `data-no-frost`: the New Year frost stays off them (their whole width is text). Read marks (`news_read_v1`) and the last
  visit (`news_last_visit_v1`, for «Вы остановились здесь» and the «Афиша» count) are local only.
- Offline with a cached head the page sets `service.headReadAt` itself (the service has no stale
  mode) and shows the stale bar. «Моё» is the user's bookmarks only: followed people, rated 8+
  and episode progress for spoilers are not wired yet.
- «Афиша» → «Новости» count: `Navigation.refreshNewsCount` loads `NewsFeedService.js` on demand
  and counts the newest day's visible items after the last visit (signed-in users only; usually
  no Firestore read, since the head and parts are cached until the next server run).
- `src/pages/settings/NewsSettingsPane.js` has two hosts: Settings → «Новости» (a draft under
  the common Save/Reset: `isDirty`, `save`, `reset`) and the page's side panel
  (`<dialog id="newsSettingsPanel">`, `autosave: true`, `showHeader: false`: onChange reaches
  the feed at once, a debounced save follows, `flush()` on close). The page links
  `../settings/settings.css` for the pane's controls; every rule there is class-scoped, keep it so.
  Four sections and one fold: «Что показывать», «Не показывать» (`data-news-hide`, pressed =
  hidden; «Продление» carries «Закрытие»), «Издания» (a `<details>` per language), «Чтение»,
  «Дополнительно». Every change repaints the pane, so open folds are remembered in `this.folds`
  and focus is restored by `focusKey`.
- Both hosts and the page follow `chrome.storage.onChanged` on `newsSettings`
  (`applyExternal`; a dirty Settings draft stays). The page's own writes (item menu, fold of
  «Главное») go through `updateSettings`, which starts from the stored copy: saving the tab's
  copy is what once brought English news back after «Русскоязычные» alone was saved elsewhere.
  Tests: `tests/newsPage.test.cjs` (keys, scripts, wiring, sync), rig
  `tests/e2e/specs/news.spec.cjs` (seeded feed, two tabs, the panel, both themes, phone width).
- The page draws the publication `filterNewsItems` leads with (`preferLang`): `displayLang`,
  `displayTitle`, `displaySummary`, `displayImage`, `displayPublishedAt`, `displayUrl`,
  `displayKind`. The RSS text in `newsBodies` belongs to the stored publication only, so it is
  loaded and shown only while `displayIsStoredMain` is not false.
- Translation is always from the item's language into the interface language (`uiLang()`);
  «Перевести» appears only when they differ. A translation is kept with its `from`, `to` and
  `sourceId` and ignored when any of them no longer matches.
- Settings v2 (`languages`, `preferLang`, `origin`, `kinds`, `types.digest`) come from
  `normalizeNewsSettings`; the pane keeps one language on by disabling the last checked one.

### Bookmarks

- `src/pages/bookmarks/`: `bookmarks.js` (ES module, `BookmarksPage`) draws and handles events;
  pure logic (items, counts, filters, sorting, collections, picker, «Продолжить», random pick) is
  in `bookmarksModel.js` and is tested there (`tests/bookmarksModel.test.mjs`); the create/edit
  collection `<dialog>` is `collectionModal.js`. The page uses no MovieCard: cards, table rows,
  the `popover="auto"` menus (anchor positioning) and the bulk bar are its own markup.
- Data: one `getFavorites(uid, 'all')` and one `getCollections()` per visit, cached as
  `bookmarks_cache_{uid}` / `collections_cache_{uid}` for 7 days (a removed key means another page
  changed the data → reload). Films come once per visit from `getBatchCachedMovies`; tab, chip,
  sort and search changes filter in memory and load nothing. Progress, user scores and the
  Calendar snapshot (`CalendarProgress.js`, no own TMDB calls) only add labels and load after.
- Addresses: `?filter=` takes a tab (`watchlist`→`plan_to_watch`, `favorites`→`favorite`) or
  `collection:<id>`; the page writes it back with `replaceState`. The old Favorites, Watchlist,
  Watching and collection pages only redirect here.
- A guest sees the sign-in screen and no collections (a guest's local ones are never shown). The
  empty screen shows only with no bookmarks and no collections, so collections stay reachable.
- «Продолжить» play opens `movie-details.html?movieId=X&autoplay=true`. «Что посмотреть?» picks a
  random «Буду смотреть» title of the kind chip (never the last pick twice in a row, kept in
  `sessionStorage`) and opens it in the same tab; hidden when that list is empty, disabled with a
  hint when the chip leaves nothing. It is not `random.html` and adds no mode there.
- The Calendar snapshot is read through a static import of `CalendarProgress.js` (owned by the
  Calendar; ids there are strings). ProgressService stays the progress source, since the bars need
  `timestamp`/`duration`, which `readWatchingProgress` does not carry.

### Calendar

- `CalendarService.js` loads «Смотрю» and «Буду смотреть» through TMDB (ID and event caches in
  `calendar_cache_v2`, a pool of 6) and writes `calendar_snapshot_v2` `{ userId, shows, events }`:
  merged events from 60 days back to two years ahead plus undated ones (`airDate: null`).
  `onProgress(result, { done, total })` feeds the page's «Обновляется: N из M».
- `src/shared/utils/CalendarProgress.js` is the only reader of the snapshot and is shared with
  Bookmarks: `readCalendarEvents`, `missedEpisodes`, `nextEvent`, `readRatedEpisodes` (through the
  service it is given), no network of its own. Changing the event
  shape or the snapshot key breaks Bookmarks; keep the contract fields (`kinoId` is a string).
- Dates are TMDB days kept as `YYYY-MM-DD` and compared as strings; never `new Date('YYYY-MM-DD')`
  (UTC midnight moves the day west of Greenwich). They are not shifted to the viewer's
  timezone: TMDB gives no air time, so the day cannot be derived reliably.
- Same-day consecutive episodes of a season merge into one event (`episode`..`episodeEnd`);
  tags `season_premiere`, `season_finale`, `full_season` use the season size from TMDB. Movies
  get one event per TMDB release type shown (cinema, digital; RU before US), or an untyped one.
- «Вышло, пока вас не было»: «Смотрю» series only. The position is the further of the player's
  (local `watching_progress_*` plus the cloud `watchProgress` via `ProgressService.getAllProgress`)
  and the last rated episode in `seriesEpisodeRatings` (`watchedPosition` / `withRatedEpisodes`;
  one get per «Смотрю» series, no list query is allowed); Bookmarks applies the same merge.
  A rated episode counts as finished;
  a title with no season/episode, season 0 or numbering beyond TMDB's season size is skipped.
  Hidden titles live in `calendar_missed_hidden_{uid}`. «Смотреть N серию» opens Movie Details
  with `autoplay=true&season=S&episode=E` of the first missed episode.
- Reminders: `users/{uid}/settings/calendarReminders` `{ items, updatedAtMs }`, mirrored to local
  `calendar_reminders_v1` (`CalendarReminderService.js`). `src/background/calendarReminders.js`
  runs one daily alarm (`calendarReminders`, 09:00 local) and on startup, refreshes the mirror
  over Firestore REST with the stored ID token, notifies once per reminder per day
  (`calendar_reminders_notified_v1`) and opens the title on click. Never one alarm per event.
- The view choice is per browser (`localStorage.calendarView`); filters are not kept.

### Studio

- `src/pages/studio/` opens one TMDB company (`studio.html?id=<company>`, `&media=tv` for the
  series tab). The «Студии» row of Movie Details links there only for studios with a
  `tmdbId` (`MetaRenderer.renderProductionCompanies`); «+N» is a button that shows the hidden
  ones in place (`toggleProductionCompanies`, `data-action="toggle-production-companies"`).
- Data: `TMDBService.getCompanyDetails` and `getCompanyTitlesPage` (`/discover` with
  `with_companies`, 20 a page, no storage cache). The rating order needs
  `COMPANY_RATING_MIN_VOTES` votes; the oldest-first order drops undated titles; the title
  order is TMDB's, by original title (checked live on 2026-11-27: Russian titles come out of
  order), so it is labelled «По оригинальному названию». The first
  popular pages of both media give the counts, so the requested tab gives way to one with
  titles, and the switch shows only when both have some. Sort key `studioTitlesSortV1`.
- Cards stay TMDB-only like the catalogue (`HomeRenderer`, `MovieRatingsEnrichmentService`).
  The user's scores follow the `data-movie-id` the enrichment writes: one batched
  `getUserRatingsForMovies` per new set of IDs, drawn with `MovieCard.setUserRating`, which
  keeps the score in `data-user-rating` so redrawn provider badges keep it. A rated title the
  enrichment has not identified yet shows no score.
- Country names come from `src/shared/data/countries.js` by a dynamic `import()` («США»);
  Intl's names are only the fallback. Test: `tests/studioPage.test.mjs`, rig
  `tests/e2e/specs/studio.spec.cjs` (the fake TMDB has studio 777).

### Popup, Profile, Admin, Settings and the rest

- Popup: a 400×520 action frame plus a side-panel variant. The feed's observer root is
  `#feedContent`; cache reads use `throwOnError` so an outage is not an empty feed, and
  `RatingsCacheService` results marked `isSuperseded` are ignored. At most two automatic page
  loads happen in a row until the user scrolls, and failed pagination waits for a retry.
- `RatingsCacheService.js` loads only on a few pages (popup, home, ratings, profile, settings,
  admin); `getRatingsCacheService()` throws elsewhere. `RatingService` rates titles on every page,
  so it checks `getLoadedRatingsCacheService()` and otherwise clears the same `recent_ratings_*`
  and average-ratings keys itself (`clearRatingsCacheStorage`); keep the two key lists in step.
- Admin reports: a `reports` document is written by any visitor, guests included. Escape every
  field, show its picture only from `https`, link its page only for `chrome-extension:` or
  `https:`. `firebaseManager.deleteReport` deletes a Storage file only at
  `reports/<id>/photo.<ext>`, whatever `photoPath` says: the admin's token can delete elsewhere.
- Profile: viewer-only data such as continue watching never shows on another user's profile.
  `ProfileInsightsView` renders the overview calendar (`ProfileActivityCalendar`) and taste match
  from the ratings snapshot and one movie batch; reactions and marathons are read only when
  «Статистика» first opens. Hours watched are kept in the cached statistics. Counted texts use
  `tn()` with `_one/_few/_many/_other` keys. A favourite person's number is the titles rated 8+
  with them (`liked`); lower ones (`other`) show in the panel but never count. Genres are counted on the page; `users.topGenres`
  is a legacy field that nothing reads. `ProfileTastePanel` owns the genre and decade charts and their
  panel: `selectFilms` must select exactly what `computeGenres`/`computeDecades` count, and averages
  are compared only over titles that have both scores. «Страны» (`ProfileCountriesPanel`, a
  subclass) opens a country in the same panel; `computeCountries` and `selectFilms({ country })`
  count every scored rating, series included, one film once per country. Country names go through
  `src/shared/data/countries.js` (Kinopoisk and TMDB spellings to ISO alpha-2 via
  `Intl.DisplayNames` plus aliases; retired codes such as DD are skipped, so «Германия» is DE);
  historical countries (СССР, Югославия) stay apart under their own name, never on a present
  country. The map is `src/shared/data/worldMap.js`, generated by `scripts/build-world-map.mjs`
  from world-atlas (Natural Earth 1:110m, rotated 11° so Russia and Fiji are whole): never edit it
  by hand. Its shapes answer the mouse only (`aria-hidden`); the list is the keyboard path. Countries
  without a shape at that scale are rounded squares, never circles. Its rows reuse
  `.insight-genres__row`, so selectors that mean genres must be scoped to `.insight-taste`. The title search filters `getRecentRatings` by
  `onlyMovieIds` from `findRatings`; the page passes `knownMovies`, so searching reads nothing.
  Local profile caches hold rendered fields only (no e-mail or admin flags), are bounded and are
  cleared on sign-out (every `profile_cache_*` key is removed). `ProfileService.loadUserRatings` keeps a
  user's ratings in `profile_cache_ratings_<uid>` and later reads only `updatedAt` or `contentUpdatedAt`
  (a review edit) at or after the newest seen, both indexed with `userId`, plus a server-side count;
  any mismatch means the full read. Every write to a rating must set one of those two fields.
  Profile and Achievements pass `localMaxAgeMs` to `getBatchCachedMovies`, which then serves compact
  `slim_movie_<id>` copies (no credits, facts, frames; only actors and directors in `persons`) for 12 h;
  a page that needs a dropped field must not use that option. Uploads use versioned names, and the old object is deleted only after the
  document points to the new one. A GIF becomes an animated WebP in the browser
  (`src/shared/utils/animatedWebp.js`, no encoder library) only when that is smaller.
- Year in review («Сеанс года», the signed-in user's own year): `YearReview.js` holds the pure
  counts. `YearReviewStory.js` is the stage: one full-window modal `<dialog>`, the timer, keys
  and cuts; it links its own stylesheets (`src/shared/styles/year-review/stage.css` and one
  `<key>.css` per scene) and the Outfit font where the page has none, so it opens on any page
  and must not depend on `profile.css`. Each page is a scene, `year-review/scenes/<key>.js`,
  registered in `year-review/scenes.js`; the contract a scene follows (page fields, `ctx`, the
  two colour poles, the `--yr-*` size scale, motion, the harness) is the comment at the top of
  `year-review/kit.js`: read it before touching a scene. A new scene needs its stylesheet
  classified in `tests/visualDesignContract.test.js`. Scene pitfalls: nothing scrolls and a
  page without data is left out, never shown empty; `[data-fit]` only fits inside a
  `minmax(0, 1fr)` track (an auto track grows with the line); `-webkit-text-stroke` draws seams
  inside Outfit glyphs; story paragraphs need `.yr-layer`-scoped colours (`.light-theme p`
  beats a single class and vanishes on reversed pages); a control that must work on pause
  uses a transition, since the stage pauses animations; `--yr-pad-x` already clears the side
  arrows. A real browser window is about 2:1 (2560×1225, 1920×940, 1366×650), lower than 16:9:
  a page whose `dvh` sizes add up past the stage's height runs under its foot there, so give
  one block the height that is left (`flex: 1 1 0; min-height: 0; container-type: size`) and
  size its content in `cqh`, and check a page at those sizes, not only at 1920×1080. A picture
  shown far above its own size is soft: `kit.larger()` asks TMDB and Google for a larger copy,
  and a Kinopoisk person photo (360px wide, no larger copy) keeps a frame capped near its own
  width (`--own` in `people.css`). The share card exists twice, the replica in `final.css` and
  the canvas in `scenes/final.js` (`renderCard`), by the same measures: change both.
  `scratch/year-review-harness/` plays the story from a fixture without Firebase (`?real=1` a
  heavy viewer's year, `?long=1` the longest texts); its `shots.cjs` writes full-size stills
  of every page at the given window sizes with a layout audit, and `card.cjs` saves the card's
  replica and its PNG side by side.
  Every entry point opens it through `openYearReview({ opener, atCard })` in
  `YearReviewLauncher.js` (one launcher and one story per page): the card and the account menu
  item through `Navigation.openYearReviewHere`, which imports the launcher on the click with a
  literal relative `import()` and falls back to `profile.html?yearReview=open`; the profile's
  banner, «Статистика» link and `?yearReview=open|card` through `YearReviewView.js`, which hands
  over what the page already loaded (`launcher.handOver`). Nothing is read on page load. On
  another page the launcher loads the classic service scripts the page lacks, including
  `kinopoisk.config.js` (without `KINOPOISK_CONFIG` `getBatchCachedMovies` returns `{}`), and
  reads through the profile's own loaders (`RatedLibrary.js`, `YearReviewExtras.js`); what it
  loaded lives until the page reloads. The stage contract the launcher relies on:
  `openPending({ year, user, opener })`, `open(review, { titles, movies, user, opener, atCard })`,
  `close()`, `dialog` non-null while the stage is shown, `toast(...)` (inside the dialog: the
  page's toasts lie under it), `onFinal` (the last page came up, once per opening) and `onClose`.
  `open()` builds the pages at once but shows the first one only when the stage can be seen
  (`revealed`), so read `index`/`playing` rather than assume a page is on. The film leader is one
  for the waiting stage and the opening scene: the waiting frame comes up only after
  `--yr-wait-in`, turns at the countdown's pace, and `leaderTurn` starts the countdown as its
  hand closes a turn; a year ready before that starts from the dark (`.is-opening`). Keep both
  leaders at the same geometry and sweep period, or the hand-over shows. Dates live in
  `src/shared/utils/yearReviewWindow.js`: the banner, the card and the menu item show from
  24 December to 31 January, the «Статистика» link always offers the last finished year;
  `localStorage` `movieExtensionYearReviewPreviewDate` (YYYY-MM-DD) pins the clock for testing.
  The film-frame card over the page (`YearReviewInvite.js`, styles in `navigation.css`, shown
  by `Navigation.refreshYearReviewCue` on every page but profile and admin) is decided by
  `yearReviewCue.js`: signed in, in the window, the year has `MIN_YEAR_RATINGS` (owned there,
  re-exported by `YearReview.js`), not opened (`yearReviewOpened`) and banner not hidden;
  availability is cached per uid and year (`yearReviewAvailable`, written by the profile, the
  launcher or one `limit(5)` ratings query); Navigation refreshes on any `yearReview*` storage
  change, so keep that prefix for these keys. «Зал» is the extension's own viewers, never
  Kinopoisk: room average `(ratingsSum − own)/(ratingsCount − 1)`, only with at least 5 others.
  Audience numbers come only from `yearReviews/{year}` and `yearReviews/{year}/viewers/{uid}`,
  written by `buildYearReviewAudience` (`functions/yearReviewAudience.js`; hourly, but it builds
  only when the newest reviewable year has no document, or once a day from 24 December to
  31 January); never count users in the client. Its hours must use the same
  `movieLength`/`duration` and series rule as `computeWatchTime`, or the percentile drifts.
- Admin: hidden until the Firestore admin check passes; user-facing copy is Russian; «Проверка ID» is
  one queue (`IdentityAiJudgeService.buildQueueTasks`): Home's local unmapped TMDB titles and the
  Firestore `tmdbFallbackQueue` (Kinopoisk films without an IMDb ID); a manual link is inspect
  first, then confirm. `AdminWorkspace.js`
  extends `AdminPanelManager` and owns routing (`#section` in the URL), first-show loading
  (`ensureSectionLoaded`) and «Обзор»; `init()` must not await section data. The overview also
  loads approvals, the ID queue, keys, Firestore usage and `getCommunityCounts`, because they feed
  the menu counters. User counters come from `getUserActivityCounts` (aggregate `count()` only,
  after the rows render); never count by downloading documents. The bundled compat SDK has no `count()`: `AdminService.countDocuments` falls back to the REST `runAggregationQuery` with the admin's ID token. Overview redraws are queued as a microtask, not `requestAnimationFrame`, which stalls in a background tab. `firestoreUsage` returns `reads.hourly` (Pacific day, by hour) and `reads.byLabel`; use them before guessing who spent the read quota. The «Эфир» card mirrors
  `#liveNowCard` from `admin-live.js` and reads nothing itself. `body.admin-page-body` uses
  `overflow-x: clip` so the sticky sidebar works.
  «Оценки каталога» lists one row per rating (all of `ratings`, read in pages of 500 and kept in
  the 24 h local cache without review text); search, user and «Показать» filter that whole list
  and pages are cut afterwards, so never filter one page of `movies` again. Admin edits go through
  `AdminService.updateRatingAsAdmin` and the separate admin `allow update` in the rules (score,
  comment, review, `ratingSource`, timestamps, `adminEditedBy` only). Deleting a rating removes
  only that document; collections live in the author's browser and are not touched.
  Its automatic check (`AdminIdentityAi.js`, `IdentityAiJudgeService.js`, `functions/identityAiJudge.js`)
  runs on opening the section over tasks not checked for a week (`aiNote.at`); it saves only above the
  threshold and after the type/year gates (`applyGates`), defers via `snoozedUntil` (Home) or
  `deferredUntil` (ratings, still `pending`, so no new index). A failed TMDB `external_ids` request is
  an error, never «no IMDb». The judge function only answers admins and only accepts candidate IDs it
  was sent. AI provenance for Home stays in the local mapping cache (the shared Firestore mapping keeps
  its fixed field set); ratings mappings record `resolvedVia`/`tmdbId`. Keep `SYSTEM_PROMPT`
  byte-stable, DeepSeek caches its prefix.
- Settings: `settings.js` loads render-blocking from `<head>` and applies the saved language from
  `localStorage['movieExtensionLanguage']` before the first paint. Without a saved language the UI
  follows the browser's locale when it exists, otherwise English. Theme and «Курсор» apply at
  once on every open page and are outside Save/Reset: `ThemeService` and `CursorService`
  (`localStorage['movieExtensionCursor']`, absent for the defaults) own them. Cursors are five
  variables (default, pointer, text, grab, grabbing); `CursorService` draws the grab hands for every
  variant, and `cursors.css` must equal its defaults (`cursorService.test.cjs` for the first three,
  the visual contract for the grab ones). A bare `grab`/`grabbing` is allowed only in files on
  `BARE_GRAB_PENDING` in `tests/visualDesignContract.test.js`.
- Random: the personal pool is device-local (`RandomPoolService`). The marathon round is Firestore
  `randomMarathons/current`, with admin actions in transactions; the function's `normalizePoster`
  matches the page's `PosterUrl` (`tests/randomMarathonFunction.test.cjs`).
- Marathon history (`shared/utils/marathonHistory.js`) is counted on the client: items of every round
  stay in `randomMarathons/current/items`, while the round document is overwritten. Finished rounds are
  immutable (the function refuses older rounds), so `loadMarathonItems` keeps them in
  `profile_cache_marathon_items` and reads `roundId >=` the latest seen, in full once a day. «watched» on an
  item is the admin's mark for the company; that a person watched a film is their own rating from
  `selectedAt` to a week after `resolvedAt`. A film's score averages that round's bringers and those
  raters; one rated only by its own bringer says nothing about the company (`ratedByOthers`). Never show `userName` stored with a rating there: it can be the account's real name.
- Random filters: included genres and countries combine with OR. The API answers 400 to a type it
  does not know (`tv-show` among them). `_toRequestFilters` drops the upper vote bound at the last
  stop. The votes slider is `RangeControl` with `stops`; the hidden native pair keeps real values.
  The panel's action bar is sticky: an ancestor with `overflow: hidden` (`body` included) unsticks it.
- Random modes: Pick, Pool and Marathon are tab panels on one page, not dialogs; only the wheel is a
  modal (`_activeModalId` is the wheel or nothing). The hash (`#pick|#pool|#marathon`) wins over
  `localStorage['random_page_mode']`. `R` rolls only in Pick. The Marathon render mirrors the server:
  each movie is its own spin among `queued` items, so the list groups states and never numbers an
  order; action buttons live in the panel (`#randomPanelMarathon [data-marathon-action]`).
- What's new: draft entries never open by themselves, and release packaging checks that the
  catalog covers the manifest version.
- Themes: `ThemeService` owns theme state, and `theme-init.js`, Navigation, the popup and Settings
  delegate to it. `movieExtensionTheme` always holds `dark` or `light`, what an older version reads;
  `movieExtensionThemeAuto` marks following the browser. Opening a page never stores the default.
  A page in a frame takes the stored theme: its own media query describes the page around it. The
  toolbar icon follows the browser's mode (`toolbarScheme`), because the worker has no media queries. `SeasonalThemeService` owns the holiday windows, the opt-out, the `season-*`
  class and `#seasonalDecor`, loads `src/shared/seasonal/<id>/` only in season and never changes
  the theme. The New Year aurora is painted in a worker (`newyear/aurora.js`, both the page's
  script and the worker's) on a canvas given away with `transferControlToOffscreen`: such a
  canvas takes no 2D context on the page again, so `NyAurora.create` puts a copy in its place
  when the same element comes back. Seasonal achievements count only ratings inside their window and stay out of
  `maxPoints()`; `tests/seasonalTheme.test.cjs` keeps the dates of those named after a theme season in step.
  `YEARLY_SERIES` (year review, Halloween, New Year) are one catalog entry per year, `<series>_<year>`,
  from the series' `first` year to next year; their metrics are maps by season year, texts live under
  the series with `{year}` (`textKey`, `yearLabel`), and the page lists the years earned plus the one
  that runs or opens next. An entry under a series' old single id is moved by `migrateLegacy`
  (`mergeUnlocks` and `earnOneOff` delete the old field), and every reader of a stored map goes through
  it. «Итоги года <year>» is written only by `YearReviewLauncher.earnAchievement`, on opening the story
  while `windowYear` is that year; its notice waits for the last page or the closing (`tellNews`), and
  `earnOneOff` says with `earned` whether the entry is new. The rules allow 128 achievement entries, room for three a year. «Путешественник»
  counts `countryKey` (an ISO code, or the folded name of a historical or unknown country), so
  one country spelled two ways counts once; earned tiers never go down (`mergeUnlocks`).
- Achievement ranks are fixed points, `RANK_THRESHOLDS` in the catalog (100 … 6200), never shares
  of the catalog total: a new achievement must not lower anyone's rank, and points past the last
  threshold are kept for later frame levels. Retiering or adding an achievement means updating
  `ACHIEVEMENT_TIERS` / `YEARLY_SERIES` in `functions/achievementStats.js` (checked by
  `tests/achievementStatsCatalog.test.mjs`) and redeploying `aggregateAchievementStats` and
  `rebuildAchievementStats`. `achievementStats/global` counts approved (or legacy) users and catalog
  ids only, each tier capped at that achievement's tier count.
- Achievement recompute: `AchievementService.sync` keeps one promise per uid (`inflight`), and
  `recompute` is a transaction that merges into the freshly read user document, so a stale tab never
  writes back tiers it read long ago; `earnOneOff` waits for it. Writers of counted data
  (`RatingService`, `FavoriteService`, `CollectionService`, `gameResults.js`) call
  `firebaseManager.markAchievementsPending(uid)` (`achievementsPending_<uid>` in
  `chrome.storage.local`). The profile recomputes at once when that mark is set, otherwise at most
  every 6 h and 30 min after a failure. Other pages recompute through `achievements/pendingSync.js`,
  which Navigation imports on signed-in pages outside the profile, admin and popup; it runs only
  where the four data services are loaded and shares the clock `achievementsNextRunAt_<uid>`
  across tabs. Every notice goes through `AchievementNotice.announceAchievements` (one toast, the
  cat's first, the news 4 s later); don't show achievement toasts any other way.
- Achievements tab: the tier dialog is a native `<dialog>` (`showModal`, `closedby="any"`), and
  closing it returns focus to the card. Filters toggle `hidden` on the built cards and never rebuild
  the SVGs. A secret achievement draws `renderBadge(def, tier, { secret: true })` and still shows
  its season chip.
- Badge look = `badgeLevel(def, tier)`: first tier 1, last tier 7, evenly between; the ribbon
  numeral and the scene use the real tier. One-offs draw a rosette, `secret: true` a shared «?»
  medal. Badge shapes of one style are merged into one `<path>` by `Ink`: keep same-fill shapes
  from overlapping with opposite winding. All gradients live in scenes; ids stay per badge
  (`ach<N>`).
- Avatar frames: `rankFrameLevel` is 1-7 for a reached rank, `CAT_FRAME` (-1) for the cat's frame,
  absent to follow the rank; 0 means no frame and is never stored. `rules/firestore.rules` lists the
  same values; whether the cat's frame is shown depends on the viewed user's stored trail.
- Rank frames (`RankFrameArt.js`, through `renderAvatarFrame`): one cinema frame for all seven
  ranks. A rank is the rank below plus its own addition (the file's header lists them), so a
  part is drawn by one function that takes the rank; keep it that way when a rank changes.
  `label` is the rank's name for the ticket (`profile.js` passes it; `true` keeps «ADMIT ONE»),
  `false` in small previews. `compact` (the navbar, 26 px across the photo) is not the large
  picture made smaller but one drawn for that size by `small()`: a unit there is a third of a
  pixel, so only the ring's metal, what stands out past the ring and one thing of five pixels or
  more can tell ranks apart. A rank-up has to show there first: after changing a rank, compare
  neighbours at 26 px in both themes (a row of all seven, magnified without smoothing), not only
  in the profile. The small picture may reach a few units past the square (the crown, the rays),
  never as far as the name 10 px beside the photo.
  A picture's gradient ids are new on every call, so the same frame can stand in the header, the
  picker and the navbar; a caller that repaints through `setMarkup` passes a key (`profile.js`:
  `frame:<level>:<words>`), or the motion restarts on every re-render. Motion is the `.rf-*`
  classes in `achievements.css`, which only `profile.html` loads: the compact picture (every
  page) must carry none of them, and what shows only while moving is hidden by an attribute
  (`.rf-chase` and `.rf-gleam` have `opacity="0"`). The compact picture's one moving part is the
  glint on the gold ring of ranks VI-VII (`.rank-frame__glint`, moved by `navigation.css`). It
  is on every page, so it has to rest for free, and anything else that moves there follows the
  same two rules. Keyframes, the `.rf-*` ones too, use `transform` and `opacity` only: Chrome
  animates those off the main thread for a part of an SVG, while the `rotate`, `translate` and
  `scale` properties get a style recalculation on every frame, at rest too. It does so only
  where the part's zoom is exactly 1, and a display at 125 % zooms the whole page, so the
  pictures take the scale back out: `zoom: calc(1 / var(--display-scale, 1))` on `.rank-frame`
  and `.nav-rank-frame svg`, with the usual scales named in `tokens.css` (an unlisted one counts
  as 1 and brings the recalculation back; their size is a percentage, which zoom leaves alone).
  And the part is drawn last, cut out by a `<clipPath>` (`glintWindow`)
  where it should pass behind something: a part that moves in the middle of the picture makes
  Chrome redraw what lies above it in another layer, which at 26 px fades the crown and the
  tub. The large picture has many moving parts, and each still stretch painted after one gets a
  layer too; a layer begins on a whole unit of the picture, between pixels at 5/3 px a unit, and
  blurs. So `stack()` opens every such stretch with an unseen `SHEET` whose corner lies a whole
  picture out (the picture's own corner fails: Chrome takes the leaning tub by its box, which
  reaches above it), the header frame is a multiple of 4 px taken down and centred by offsets,
  never a transform, and parts that turn, shift or grow sit in `.rf-crisp`, whose never-reached
  `scale(2)` has Chrome draw them at twice the size. Keep moving parts together: each still
  stretch after one costs a layer of 255 units square. A paused animation keeps its layer, so a
  still reference has to pose the parts with `animation: none`. Layout limits of the large picture, in the
  frame's 120 units: still, it stays inside the square (the picker gives it no more; only the
  kernel that hops out of the tub leaves it, upwards), nothing but the ring's light sits right of
  x ≈ 112 below the photo's middle (the name starts 24 px from the photo), nothing reaches lower
  than the ticket (y ≈ 114). A rotated part's `getBoundingClientRect` overstates it: measure
  contours (`getPointAtLength` through `getScreenCTM`) when checking these. `tests/achievementBadge.test.mjs`
  holds the node budget (150, compact 56) and the rank each part appears at.
- Cat trail (`catTrail.js`, `CatDen.js`): `steps` are stored in `achievements.cat_trail`
  beside the tier and never go down. The recompute finds steps 1-2; step 3 is written only by
  `completeTrail` and cannot be recomputed, so `sync` writes changed entries by field path, never the
  whole `achievements` map.
- The cat's scene: `CatDenArt` only draws, `CatPuppet` owns every movement as springs (a pose is a set of
  targets, see `CatPoses`), `cat-den.css` owns light and colors through registered `--night`, `--moon`,
  `--beam`, `--face` and `--warm`. Stories are chains of `wait`/`tween`, so a press can skip them and
  closing drops them. The room is a layer of its own and the drawing has no SVG filters; `lights()`
  rehearses every pose behind a dark stage, because a first drawing stalls the GPU. `CatFrameParts`
  pictures are cut from the same artwork as `kitty-label.webp`: replace them together.
- Cat den (`CatDen.js`): one `state` object and one `CatDenClock` per `open()`. Every timer goes
  through `clock.later/wait/pause` (one `Set`, cleared in `dispose()`); async continuations check
  `clock.disposed`. A skip is `clock.skip(fxLayer)`; reward animations go through `clock.play`, so a
  skip lands them at their end. The stage is `role="button"` from opening; its `aria-label` and the
  grab cursor follow `data-mode` (story, watching, petting, startled, saving, reveal, done), and E2E
  waits for `aria-label="Погладить кота"`, not for `role`. `catDenSeen_<uid>` is written in
  `settle()`, after the story played or was skipped, never at `open()`.
- Cat den host API: `open(steps, uid, { restoreFocus })`; `advance(steps) → boolean` (false when
  closed; `TRAIL_STEPS` means the last step is stored and brings the reveal); `onPetted({ writing })`,
  where the host calls `writing()` as the write starts (`AchievementsView.finishTrail`: 10 s timeout
  from then, 30 s before). `StrokeMeter.js` measures speed over `WINDOW_MS` (28 ms) from the
  interpolated window start, and a gap longer than the window is a hand at rest. `CatDen.js` keeps
  re-exporting `StrokeMeter` and `STROKES` (`tests/achievementEngine.test.mjs` imports them from
  there); unit tests are in `tests/catDen.test.mjs`.

## Live channel and watch rooms

- **Live channel** (`CinemaChannelService`, `LiveSchedulePlanner`, `LiveStandby`,
  `LiveProgramme`): scheduled entries reserve `[startedAt, endsAt)`, and `playbackStartedAt` is a
  separate seek clock, never a grid boundary. Occupancy edits use a fresh bounded query and the
  `settings/cinemaScheduleState.revision` guard, so a stale edit is rejected. Admin pause, resume
  and seek are published only after a typed press on the player's own controls, and every other
  media move is pulled back; viewers have no playback control. A catalogue length never ends a
  fixed slot early (`lengthIsExact`); the first admin player on air stores the real file length
  once (`movie.durationMeasured`) and extends the slot only when the file is longer. Personal
  progress never picks a broadcast episode, and the player locks the broadcast selection. Run
  `npm run test:live-planner`.
- **Watch rooms** (staging): the `watchRoomsStaging` function uses server-only
  `watchRoomsStaging*` collections and the isolated `watchrooms-staging` RTDB, whose public URL
  `FirebaseManager` owns; RTDB rules, not URL secrecy, guard access. Roles are server-owned. The
  owner and controllers publish play, pause, seek and the series selection, while tracks,
  subtitles, quality, volume and speed stay local. `effectiveAtMs` is estimated server time, and
  drift is corrected by seeking only. Presence is per tab (`presenceV2/{uid}/{connectionId}` with
  `onDisconnect`); a transient disconnect never calls `join`, and terminal `409`s are not retried.
  The client checks the invite's film and sends only the server part of the code.
  `WatchRoomStagingController` waits up to 10 s for auth and calls `globalThis.setTimeout` and
  `clearTimeout` as window methods, never as unbound callbacks.

## Games

- The bar's «Мини-игры» links to the page `src/pages/games/games.html`: `GamesModal` in page mode
  (`new GamesModal({ mount })`) draws a catalogue there and one screen per game, routed by the hash
  (`games.html#tetris`); leaving a game returns to the catalogue, Tab is not trapped and keys typed
  in the bar never reach a game. The board's box comes from `games.css` and the flat canvas is sized
  to it in `setupCanvases`. The dialog mode stays in the class but nothing opens it now.
- The 3D arcade games keep distinct angles (Tetris straight front view of the well, Snake high
  map view, 2048 straight on from front and above, all through long lenses). The owner rejected
  sideways turns (azimuth/spin) on Tetris and 2048 as a "weird tilt": keep them square to the screen. `cameraFit.js` frames
  each angle and centres it with a view offset, so a camera move must keep the offset in place.
  `renderSupport.js` holds what the scenes share (WebGL check, rounded square, seeded random):
  import from it rather than copying into a renderer.
- Game results for the achievements: a finished game is reported once through
  `src/shared/games/gameResults.js` (`recordGameResult`), one `FieldValue.increment` write to
  `users/{uid}.gameStats.played|won.<game>` plus `feats.<game>`; keys are `GAME_IDS`, and the rules
  allow only those three maps of at most 16 games. `GamesModal` reports the games it hosts; chess,
  Battleship and Salvo report from their pages, online ones only for an end seen live (a game opened
  already finished reports nothing), so a result never counts twice. `GamesModal.reportEnd` drops an
  arcade run lost within `MIN_COUNTED_RUN_MS` (15 s), so starting and dropping games opens nothing.
- `GamesModal` owns the menu, lifecycle, stats, overlays and keyboard routing. Each game is a
  module under `src/shared/games/`, created only when selected, with strings from `gamesI18n.js`.
  Bundled data (WordGuess, the quiz pool) lives under `src/shared/data/` and is never copied into
  `chrome.storage.local`. WordGuess puzzles are generated at build time
  (`scripts/generate_word_guess_puzzle.py`, `scripts/generate_word_guess_schedule.py`); the
  embedding model never ships in the extension.
- `libs/three.games.min.js` is the one tree-shaken three.js subset: a new import from it needs
  `npm run vendor:three` (`tests/rubiksCubeGame.test.js` checks the exports).
- Rubik's Cube: CSS `rotateZ` turns clockwise on screen, so a model turn with direction `-1`
  animates with a positive CSS angle.
- Tetris: `TetrisGame` keeps the rules and the loop; `TetrisCanvasView` draws the previews and
  the flat board, and `TetrisRenderer3D` (imported lazily in `start()`, never in jsdom) lays a
  WebGL canvas over `#gameCanvas` and adds `.has-tetris-3d` to the wrapper. Views get snapshots
  and events (`onRotate`, `onLock`, `onLinesCleared` before the rows go, `onLevelUp`,
  `onGameOver`) and never feed back; `stop()` and a lost context dispose the 3D view.
- 2048: `Game2048` keeps the grid, rules and the 2D fallback; `Game2048Renderer` (imported
  lazily in `start()`, never in jsdom) lays a WebGL canvas over `#gameCanvas` and adds `.has-3d`
  to the wrapper. The game shows a move with `animateMove()` (resolves on landing, a timer covers
  hidden tabs) and the settled grid with `sync(grid, { spawned, merged })`; the renderer never
  changes the grid. Swipes still reach the wrapper through the canvas. Its look is its own:
  floating blocks over nests in a bare floor, no board or frame (each 3D game gets its own
  idea; chess keeps the only framed board).
- Chess 3D: piece geometries carry two material groups (0 wood, 1 metal), so pieces take
  material pairs. `setPosition()` accepts `mate` (the mated king's square) and keeps that king
  lying down; `animateMove()` resolves only after a mated king has fallen. Effects (landing
  squash, ripples, knocks, check wobble) are cosmetic and may be overwritten by
  `setPosition()`. The shadow map is redrawn only on `requestRender()` with shadows; the check
  pulse asks for frames without them.
- Each 3D game has its own spatial idea; do not give them a shared board, stand or frame.
  Tetris is a well of light tubes in empty space; Battleship is open sea with no frame (the
  transparent sea plane fades out past the field, buoys mark it, labels lie on the water with
  `depthTest: false`).
- Battleship's ship parts are `SHIP_PARTS` (hull, boot, deck, structure, metal, glass), one
  geometry and one material per part. Blasts light the water from a fixed pool of two
  `PointLight`s that stay in the scene at zero intensity: adding or removing a light would
  recompile every lit material mid-game.
- Battleship, chess and Salvo («Залп») are full pages. Online play has one writer each, the
  server-owned `battleship`, `chess` and `zalp` functions (Bearer ID token, extension-origin
  CORS, approved profile), and clients never write their collections. Each pure UMD rules file is
  copied byte for byte into `functions/` (`battleshipRules.js`, `chessRules.js`, `zalpRules.js`),
  and a test enforces the copy. Games against the computer never reach the server.
- Battleship keeps idle timers on the server clock (`serverTimeMs`). Its WebGL boards keep an
  invisible ARIA grid that owns focus, keys and what screen readers hear, and fall back to the
  flat board without WebGL or after a lost context; chess has the same flat fallback.
- Salvo is deterministic: every rule runs in `Game.tick()` at 120 Hz on per-tick controls,
  randomness comes from a per-turn seeded generator, and camera, particles and toasts never feed
  back. The server never runs the physics but checks every turn result
  (`ZalpRules.checkSnapshot`), and a turn stream must continue exactly where the stored one ends
  (`STREAM_POSITION`). Terrain fades subtract from the density and never multiply it, so no
  island is sliced flat at the map edge. `zalp.css` is token-only.
- Snake: `SnakeGame` keeps rules, timing, input and the flat 2D board; `SnakeRenderer3D`
  (imported lazily in `start()`, never in jsdom) puts a WebGL canvas under `#gameCanvas`, which
  then draws only the start hint (`.snake-3d` on the wrapper). The view reads `snake`,
  `prevSnake` (cells before the last step), `stepCount` and `getStepProgress()` every frame and
  hears `onEat` / `onGameOver`; it shows the board one step behind the rules, so the eaten apple
  stays until the head reaches it. With the 3D view up the modal's `onGameOver` waits
  `GAME_OVER_DELAY_MS` for the death animation; `stop()` clears that timer. Pause keeps the
  travelled part of the step. Its idea: 400 separate tiles floating in the void that react to
  the snake (sink, glow, ripple); no board, stand or walls, the field ends where the tiles do.
- Salvo's renderer draws into an off-screen target (RGBA16F with `EXT_color_buffer_float`,
  multisampled when it can) and `present()` adds bloom, grading and the flash; without the
  post targets it draws straight to the canvas. `ZalpGame.render()` collects point lights each
  frame from particles flagged `light` (`li`, `lcol`, `flash`) and from flying shells. `Z.FX`
  runs inside `tick()` but only adds particles with `Math.random`; it must never touch state.
- Unit suites: `test:battleship`, `test:chess`, `test:zalp`; two-browser specs:
  `npm run test:e2e -- battleship` (or `chess`, `zalp`).

## Windows updater and Hub

- `com.movielist.updater` (`native-host/Updater`) validates signed metadata, stages ZIPs, replaces
  the unpacked directory through one recovery directory and confirms activation before cleanup.
  It never accepts shell commands or arbitrary paths from the extension; setup and apply take
  named locks, and older Setup binaries cannot downgrade it. `MovieListUpdater.csproj` `<Version>`
  is the only updater version source, and signed feeds keep the 1.1.4 `minUpdaterVersion` floor.
- Secrets (`update-signing-private.pem`, `serviceAccountKey.json`) live in the sibling folder
  `../MovieListExstension-secrets/`, never in the repository root: Chrome loads the unpacked
  extension from the root, so any file there ships inside the extension and its pages can read it.
- `UpdateService` owns update state in the extension. Manual updates ask for confirmation when
  playback is detected, and automatic ones wait for a safe moment. Only extension-owned playback
  counts (extension pages via `UPDATE_QUERY_PLAYBACK`, the offscreen radio); never scan ordinary
  tabs. Keep `checkUpdates` alive across worker restarts (create it only when missing), treat
  only an unexpired `deferredUntil` as a deferral, and let the six-hour `nextCheckAt` throttle the
  metadata download, not the install of a release already found. Diagnostics exclude metadata
  bodies, signatures and signed URL query parameters. Component checks use the separately signed
  `components.json`; a component's `recovery_required` never blocks extension updates, and an
  absent Suite is installed only on an explicit request. While the host runs a component worker
  it refuses the extension's `apply` (`UPDATE_IN_PROGRESS`); that is a queue, not a failure:
  `UpdateService` records `waiting_for_component`, retries on `checkUpdatesSafeRetry` every
  minute and installs once the worker is done. `syncNativeOperation` must not replace that wait
  with the host's finished journal of an earlier extension update.
- `MovieListSetup.exe` is the single download. The Hub (WebView2 on a private origin) reuses the
  extension's `theme.css` and `tokens.css`, and `HubPrompt` loads from Navigation, never in the
  popup. Release steps are in `docs/UPDATER_RELEASE.md`.

## Open issues

- `docs/TASKS.md` tracks open work; remove an entry when it is done.
- The updater is Windows-only, and the first install still needs Developer Mode and one Load
  unpacked. Native Host end-to-end acceptance, multi-profile path mapping and the signing secret
  setup remain deployment work.
- Watch rooms are staging-only: multi-profile acceptance with native providers (owner
  play/pause/seek, viewer correction) is still needed before production.
- The Numbers relies on manually verified mappings and a small local HTML cache; it is not a
  licensed OpusData feed.
- Adding a Jackett tracker still needs Jackett's own administration; Settings only configures or
  deletes existing ones. Arbitrary unprepared seeking in a downloading torrent is unsupported.
- Legacy scalar reaction fields stay readable until a separately reviewed minimum-client-version
  migration.
