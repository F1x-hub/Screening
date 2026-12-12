# Firestore data

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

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
