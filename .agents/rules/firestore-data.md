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
- A person's ratings have one reader, `RatingService.loadUserRatings(uid)`: the copy
  `profile_cache_ratings_{uid}` plus three light requests side by side (changed by `updatedAt`, edited
  by `contentUpdatedAt`, the count); another count means a full read. So every write to a rating sets one
  of these two fields, and a score is never looked up by a document ID (half of the records have a
  legacy one). `followScores(uid, draw)` gives the kept scores and then the current ones,
  `getScores(uid)` the current ones; ratings are public, so neither waits for the sign-in.
  `invalidateRatingsCache(uid, changed)` puts a change into the copy.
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
- `getMoviesByAvgRating` orders ties by `__name__`. Legacy documents without
  `lastRatingUpdatedAt` are merged into the first page (`getMissingSortFieldMovies()`): the look
  through all rated films (`getRatedScan()`, kept for 12 hours) finds their IDs.
- `cacheMovie()` keeps this browser's copy even when the shared document cannot be read or written,
  and a film without its cast (one rated from a list) never replaces a fuller copy. The SDK runs with
  `ignoreUndefinedProperties`: without it one `undefined` field failed the whole write.

- `RatingService.saveRequest()` is the one way the dialog's choice becomes a write: texts alone go
  through `updateRatingText`, a score through `addOrUpdateRating`, where a `null` comment keeps the
  stored one. An untouched text is never sent. `RatingDialog.remove()` is the one way to delete a
  rating: it is off the page at once and back after a failure. `getRating()` throws when the database
  did not answer; `null` means there is no rating.

### Other collections

- Unrated films are never written to Firestore: their metadata and parsed KP/IMDb ratings live in
  `local_movie_cache_{kinopoiskId}` and are promoted on the first rating. Such a record may hold
  ratings without a film, so `getCachedMovie` ignores one without a title.
- Bookmarks: `FavoriteService` (`favorites`) is the only source; nothing reads the old `watchlist`
  and `watching` collections, and their pages only redirect. Statuses are `watching`,
  `plan_to_watch`, `watched` or `null`; «Избранное» is the `isFavorite` mark, independent of it, and
  a record with neither is deleted. The ID is `{uid}_{movieId}` with a numeric `movieId`. Changes go
  only through `setStatus`, `clearStatus` and `setFavorite`, which keep everything else in the
  record and answer `{ bookmark, previous }`; `restoreBookmark(previous)` is the undo. A stored legacy
  `favorite` status reads everywhere as `watched` + heart (`FavoriteService.normalizeBookmark`,
  `matchesList`), and no write stores it again; `getFavorites(uid, 'watched')` also queries that
  status, `'favorite'` and `'all'` read every bookmark and filter in memory. Views with many cards read
  bookmark states once with `getBookmarksBatch(userId, movieIds)` and fall back to `false` when
  signed out or on failure.
- Copies: `bookmarks_cache_{uid}` and `collections_cache_{uid}` (`{ [list], timestamp, changedAt }` in
  `chrome.storage.local`) are what Bookmarks draws first and the Calendar tracks. Every write to
  `favorites` or a collection, on any page, changes the copy too (`FavoriteService.changeCopy`); a
  list just read becomes the copy only when nothing changed since the read began (`keepCopy`). A
  copy without its list means «read it whole». What a page draws is `readCopy`, which lays the changes
  still waiting to be written over the copy (`withKept`); `storedCopy` is the copy alone, for
  comparing with the database. `refreshCopy(uid)` reads the bookmarks again when the copy
  is an hour old or the database counts another number in «Смотрю» or «Буду смотреть» (no index
  answers what changed since). One-time moves write through `commitMove`, which
  ages the copy first, so a move cut by leaving the page is not hidden for an hour.
- Lists of films never download whole `movies` documents (up to 110 KB each): they take
  `MovieCacheService.getFilmCards(ids)` or the queries of `MovieCacheService` (`RATED_FIELDS`), REST
  reads of named fields (`firebaseManager.readFields` by ID, `queryFields` with filters, an order and
  pages; only collections anyone may read, no sign-in is sent, times arrive as ISO text). They throw
  when the database did not answer; a film without a document is absent from the answer. A new pair
  of filter and order needs an index in `rules/firestore.indexes.json` and its own deployment.
- The films of a whole rating history (Profile, achievements, «Сеанс года») come from
  `MovieCacheService.getLibraryFilms(ids)`: compact copies `slim_movie_<id>` (`LIBRARY_FIELDS`; actors
  after the tenth keep only `id`) serve for a month, the films without one are read in parts of 50, and
  each part is kept as it comes. `withCommunity` adds `ratingsSum` and `ratingsCount` no older than
  12 hours. A page that needs another field adds it to `LIBRARY_FIELDS`; copies written before that
  lack it for up to a month.
- Reads: `FirebaseManager.askTheServer()` sends every `get()` to the server. It brings an answer or
  throws `unavailable`: at once without internet, else after about 8 s of repeats over a new
  connection. That error is a failure, never an empty list, and is not cached; services that
  swallow it take `{ throwOnError: true }` (`getFavorites`, `getCollections`, `getUserProfile`).
  Listeners are outside this rule: an empty snapshot with `metadata.fromCache` means that the server
  was not reached. Test: `tests/firestoreReads.test.cjs`.
- Changes shown before they are stored are written through `FavoriteService.write()` (bookmarks) and
  `writeInCollection()`. Each is kept in `localStorage` (`bookmark_changes_v1_{uid}`) until the server
  has it, and the next page of the extension finishes what a closed one left (`finishKept()`, which
  reads wait for); Web Locks tell whether the page that made the change is still open. Ratings do
  the same with the dialog's draft (`rating_draft_v1_{uid}_{movieId}`, `RatingService.finishSaves()`).
  Never start such a write past them. A press before the sign-in is confirmed is kept for the saved
  account and written after it. Changes of one film go one after another
  (`FavoriteService.inTurn`); a change of many films is one write (`changeMany`, `restoreMany`,
  `setInCollection`), whose answer carries the records «Отменить» puts back.
- One-time moves `migrateLegacyFavorites`, `migrateRatedToWatched` and `migrateNumericIds`
  (Bookmarks starts them after load) run once per account, not per computer: done is a field per
  move (`FavoriteService.MIGRATIONS`) in `users/{uid}/settings/migrations`, written only after every
  batch, so a failed run repeats. The `chrome.storage.local` keys are only a cache of it. An unreadable account
  document makes the move wait (a rerun elsewhere would bring back titles the user removed). A
  `permission-denied` refusal (unapproved account) is remembered in `chrome.storage.session`
  (`bookmarks_migration_denied_v1`) and not retried until the browser restarts.
- «Оценка → Просмотрено»: after a saved title rating `RatingService.applyBookmarkRule` calls
  `FavoriteService.applyRatingRule` (`statusAfterRating`: no status or «Буду смотреть» →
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
  (a missing field would count as legacy-approved), and users cannot change either. A sign-in only
  creates a missing profile (`UserService.ensureUserProfile`, in a transaction) and never writes an
  existing one: the name and the photo there are the user's, not Google's. Pending and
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
- Read budget: a page opens with the head and the changed parts of the three newest days
  (`OPEN_DAYS`, the issue needs them), a further day is 1-2 reads, an opened item at most 1 (`bodyRef` names its text part).
  `src/shared/services/NewsFeedService.js` caches parts by id and `rev`, and reads nothing
  until the next run is due. Keep parts under `PART_BYTE_LIMIT` (750 KB, well below 1 MiB), keep
  long fields as JSON strings or `bodies.{id}` strings (not maps of maps) so index entries stay
  few, and never query collections: retention deletes days older than 7 by id from the head.
- Stories: `functions/newsStories.js` gives a cluster `story: { key, name, nameRu? }`, the film or
  series it is about. The names of the last 7 days stay in `newsState/collector.stories`, so keys do
  not change between runs. `event: { date, what? }` is a date the news names, `YYYY-MM-DD` or
  `YYYY-MM`. Only clusters of the 48-hour window are looked at again; older ones keep what they have.
- AI digest: `functions/newsDigest.js` asks DeepSeek for `ru: { title, text }`, `subject`, `event` and
  `noise` and marks the cluster `digested`, so none is paid for twice (at most 30 a run and 250 a UTC
  day, counted in `newsState/collector.digest`). It spends the owner's balance and is **off** unless
  `NEWS_AI_DIGEST=true` in the git-ignored `functions/.env.movielistdb-13208`. Every field of the
  answer is checked before it is stored; a failure leaves the news as the outlets wrote it.
- `head.top` is no longer read by the page but stays for released versions of the extension.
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
