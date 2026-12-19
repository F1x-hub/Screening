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
- The poster column is 260px wide and stays in view beside a long tab: poster, the ratings
  plate, `.hero-watch-split` («Смотреть» and the joined «Скачать», one control with a hairline
  between the halves) with the resume note under it, then `.hero-secondary-actions` («Оценить»
  and the admin-only icon square «Анонсировать», which `patchAdminControl` inserts there).
  `.watch-movie-progress` draws the position along the button. Check new labels at 260px.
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
