# Player and sources: native provider frames (KinoGo, Ex-FS, Allplay balancers)

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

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
