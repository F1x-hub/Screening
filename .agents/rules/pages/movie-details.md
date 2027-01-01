# Pages: Movie Details

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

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
- The side column (`--md-side`: 260px, 220px up to 1024px) stays in view beside a long tab: poster (a button that
  opens it whole), the ratings plate, `.hero-watch-split` («Смотреть» and the joined «Скачать», one control with a
  hairline between the halves) with the resume note under it, the status with its menu and the heart, then
  `.hero-secondary-actions` («Оценить» and the admin-only icon square «Анонсировать», which `patchAdminControl`
  inserts there). `.watch-movie-progress` draws the position along the button. The summary of the reviews takes the
  same width. Check new labels at 220px.
- The head says year, countries, genres, length and age in one line (`renderHeroFacts`), so «О фильме»
  (`MetaRenderer.renderAboutTab`) must not repeat them. Its groups are `renderMetaGroup` sections; a row whose value
  can come after the first paint is rendered hidden (`keep`), and CSS hides a group without visible rows and shows
  `.meta-empty` only while no fact is known. The title is text: `logoUrl` is not drawn.
- The page's frame is the film's backdrop in `#movieAtmosphere` (`Utils.setPageAtmosphere`),
  set on every render and emptied for a film without one; there is no backdrop inside the head.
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
  load those files before `movie-details.js`.
- The page generation advances only for another film or an unload, and every async write proves
  it first. The first frame of the film already carries the viewer's score and bookmark
  (`readKeptState`: the kept ratings, the kept copy of the bookmarks and, for a guest too, the local place in the film), and «Оценить» and the
  menu work in it; personal reads then patch their own regions (`Promise.allSettled`).
- A personal read is older than a change of the viewer's that began before the read ended, a write
  still on its way included: take `followChoices(movieId)` when the read starts and ask it when the
  read ends. `readPersonalMarks` («Похожие», the history) answers from the kept copy, and its
  `onRead` corrects the cards.
- Before auth resolves, only what this browser keeps may render: the film
  (`getCachedMovie(id, { localOnly: true })`) and the saved account's marks. `getViewer()` is that
  account until Firebase answers; another account or a guest clears the marks at once. When this browser keeps an account, the shared document
  of a film it does not keep is asked for meanwhile (`copyRead`), and drawn only once
  `getVisitor()` has answered. KP/TMDB aggregation, player preload, personal reads and admin
  controls wait for auth. Auth gets up to 15 s, and an unresolved auth is a retryable connection
  error, not a guest session. Metadata loads have a 25 s deadline.
- A stored copy with a description, genres and persons is drawn before Kinopoisk and TMDB answer
  (`onBaseMovie`), whatever its age. The database may hold a film back for
  `MediaAggregatorService.COPY_WAIT_MS`; after that Kinopoisk is asked. On the Home route, which never asks
  Kinopoisk, its part of the film comes from the copy.
- Sources are looked for on the first film shown to a known viewer (`WatchActions.filmShown()`), a copy or
  Kinopoisk's part alone, and once more with the whole record. `autoplay=true` plays once, on the first
  of the two that is enough (`startAutoplay`): an episode the copy does not know waits for the whole film.
- Reviews (`UserRatingsPanel.drawRatings`) are drawn from `latestRatingsSnapshot` alone: cards with words first,
  newest first, then rows «Без отзыва» with the viewer's own first. A card whose data did not change stays the same
  element (`drawnFrom`), so a rating moving between the lists keeps the others, their menus and the focus. The query
  has at most 50 ratings: past that the average and the number come from the film's totals, the count of reviews is
  left out and the bars say what they show. The listener stops while the tab is hidden, and the list stays on screen
  for the return. One's own review goes at the confirmation and comes back if the database refuses; one deleted
  elsewhere goes too (`followOwnRating`). Test: `tests/movieDetailsReviews.test.cjs`.
- Dialogs use `role="dialog"`, `aria-modal="true"` and an accessible name, share one focus
  lifecycle and close topmost first on Escape. The lists of the player's title bar are one layer,
  `player-list`; none of them has an Escape handler of its own.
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
- The episode list («Серии», the open tab of a series) shows a part of a long season, kept in
  `seasonsBrowserView`: over 30 episodes are split into ranges with a «go to number» field, and
  over 12 show only the rows around the current one. A progress tick must not change the view,
  or a row moves from under the pointer: patch rows through `refreshEpisodeRows`, and call
  `resetEpisodeView` only for a new season, range or number. One rating scale or one «Отметить и
  предыдущие?» is open at a time; the latter appears only after the viewer marks an episode with
  unmarked released ones before it, and «yes» is one write (`markManyCompleted`).
- A pending «просмотрено» is tracked in `episodeWatchedPending`, not with `disabled`, which would
  drop the keyboard focus. Arrows on the rating scale only move the focus; Enter or Space saves.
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
  `MediaAggregatorService.MEDIA_SCHEMA_VERSION` when those fields change. «Похожие»: Kinopoisk's `/like/` page first
  (3.5 s at most). TMDB's list is asked for beside a page that is slow, and its films are looked up
  on Kinopoisk (this spends the API quota) only when the page gave fewer than four; the page's own
  films stay in front. A TMDB that was needed and did not answer rejects, and the section offers
  «Повторить»; HTTP 404 means there are none. Fewer than four cards fold the section. Franchise parts are batch-mapped once and never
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
  «Видео и кадры» opens on `renderMediaMosaic` («Всё»: up to three videos, the main one large, then stills);
  «Видео» and «Кадры» are grids of 12. The number of columns and the 16:9 rows follow the section's own width
  (container `md-media`). The panels share one cell of `.md-media-stack`, and a closed mosaic is `hidden` but laid
  out (`visibility: hidden`), so another tab does not move the page; under 740px it leaves the layout.
  The section is rendered inside `.movie-detail-description`, whose `p` rule (32px margin, body
  text size) outranks a single class: use `div`/`span` for text inside the section, not `p`.
- `ImageLightbox` (shared): pictures sit in `#shared-image-lightbox-stage`, a fixed 16:9 stage;
  the `<img>` has `pointer-events: none`, so the stage takes clicks — its halves page, it never
  closes. Only a click whose target is the overlay itself, the close button or Esc closes.
- «<Франшиза> — вся история» (`#movieHistorySection`) is one rail for the TMDB collection parts and
  Kinopoisk `sequelsAndPrequels`, merged by stable IDs only (never titles) and sorted by year;
  the old «Франшиза» and «Сиквелы и приквелы» sections are gone. Personal data for both rails
  comes from `readPersonalMarks()`: one `FavoriteService.getBookmarksBatch` and one
  `RatingService.getScores` per rail, null when signed out, empty on a failed read
  (never an invented mark). History marks are patched after render and cached per title in
  `historyMarks`; whatever changes a film's status, heart or score on the page calls
  `changePersonalMark(movieId, change)`, which repaints both rails.
- «Похожие» cards are `MovieCard` with `ratingBadges: 'kp'` and `personalMark`; the switch
  «Скрыть просмотренные» stores `'1'` under `movie_details_hide_watched_similar` and shows only
  when personal data was read. Sections with too little data fold through `.md-collapsible`
  (`data-collapsed`, `inert`, `aria-hidden`) and stay in the DOM; errors keep the section with a
  `.md-rail-status` retry row (`retry-franchise`, `retry-similar`).
- Announce stamp (`src/pages/movie-details/announce-stamp/`): three.js is imported only when an
  announcement plays, and `scripts/vendor-three.mjs` must collect the stage's imports. The poster
  is fetched as a credentialless CORS blob so the canvas stays untainted. Every tunable is in
  `DEFAULT_ANNOUNCE_STAMP_SETTINGS`, and the exported JPEG (at most 3 MB) is exactly what
  `SCHEDULE_ANNOUNCE` sends as `stampImage`. The background passes it to the `screeningAnnounce` function,
  which checks the administrator and alone holds the bot's secret (`ANNOUNCE_BOT_SECRET`, equal to
  `API_SECRET` on Vercel): never call the bot from the extension. Chrome may fail to start the
  worker, and then `sendMessage` never settles: both messages go through `askWorker()` (`announceFlow.js`),
  which ends the wait. Tests: `npm run test:announce-stamp` and
  `tests/e2e/specs/announce-stamp.spec.cjs`.
