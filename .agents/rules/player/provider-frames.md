# Player and sources: native provider frames (KinoGo, Ex-FS, Allplay balancers)

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- `PLAYBACK_SELECTION_RESULT` counts only from the active frame's window and expected origin,
  with matching provider, season and episode and status `APPLIED` (`DISPATCHED` is not success).
  A newer request or `RESET_PERMANENT_VIDEO` invalidates older ones, and cleaner-side success is
  a strict `true` after the provider DOM confirms it. That message is for frames: the page takes
  its own player down by `MovieExtension_PlayerCleaner.reset()` at once. A message to itself came
  after the next player was built and took that one's keys away.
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
- Allplay's adverts are off: `switchOffAllplayAdverts` (`provider-ad-guard.js`) sets `ads.enabled` to false
  as the page's inline script parses its player's settings. Should Allplay hand them over another way, the
  adverts return in `video.rmp-ad-vast-video-player` (rmp-vast), hidden and muted, and pause the film for
  about 20 s each. `findContentVideo` must never return that element: the film then goes on detached and is
  reported as `no-playback`. A blocker hides all this, so check Allplay frames without one too.
- Allplay replaces its `<video>` and the wrapper about a second after load with a new element
  that has a blob source and `preload="none"`: no `loadedmetadata` comes before a start, and a
  start needs our player (`PLAYER_READY`, `movieExtension_applySelection`). The cleaner takes
  such an element over on its `loadstart` and observes again when the observed root is detached.
- `replacePlayer` mounts on `loadstart` too, so the film may be paused and have no metadata while the
  player is built. An exception there leaves the provider hidden and our dock missing; the
  `queueMicrotask` after the insertion then gives the video the browser's controls. Site-kept
  settings (`movieExtension_nightAudio`, «Ровная громкость») reach branches the rig's clean profile never does.
  `onHostResumeMedia` waits a task, so the site's own place (`trackLocalProgress`) goes first and the
  host's wins.
- The provider's own player is never seen: `.mre-provider-cover` (on `<html>`, so checks that
  read `<body>` see the provider's text) stands from `document_start` until our player mounts,
  and again when our wrapper leaves the page. It turns from loader to play button after 8 s.
  `releaseProviderCover` drops it for good on a challenge, a page without a video, a player in a
  further iframe, any `PLAYER_SOURCE_STATE` other than `ready`, and a press that mounts nothing
  in 6 s; an advert in its own element only hides it. Not on `widgets.kinopoisk.ru`. Tests:
  `tests/playerProviderCover.test.cjs`, `tests/e2e/player/cover.spec.cjs`.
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
  never replaces a newer section. A redraw keeps the focus in its column.
- One list over the picture at a time. The player owns two panels, the settings and the list of keys
  (`PANEL_PARTS`, `openPanelOf`, `closePanel` in the cleaner); the page owns the title bar's lists, an
  open one known by `aria-expanded="true"` in `.cinema-top` (`getOpenPlayerList`; the torrent panel is
  a screen of its own). `PLAYER_CONTROLS_VISIBILITY { visible, paused, menu }` tells the page that a
  panel opened, and it closes its lists; a press on the title bar sends `PLAYER_MENU_CLOSE`.
  `.player-stage.has-player-menu` leaves only when the player reports `menu: false`: taken off earlier,
  a late «open» closes the list that took the panel's place. A press beside closes and does nothing
  else: `bindPictureToggle` in the player, the stage's `::after` over a source's frame (it leaves the
  row of buttons free).
- Escape closes the player's panel first. With none open a frame sends `PLAYER_ESCAPE` and the page
  closes its topmost layer (`closeTopLayer`, never the player of a broadcast). The focus goes back only
  to a button Tab had reached (`tabbedListButton`, `tabbedGear`): a ring on a button pressed by the
  mouse holds the title bar over the film and takes Space for itself.
- The list of keys names what works in this player now (`hasKey`, `isFilm`). Its styles are the
  cleaner's: a provider's frame never loads `player.css`, and its CSP may refuse `style="…"`, so
  variables go through `style.setProperty`.
- A picture under 760px is small on both sides, `@container player-modal (width < 760px)` on the page and
  `@media (width < 760px)` in the cleaner: the episode list hangs below it, and while a panel is open it
  is at least 320px high and the title bar is hidden. Tests: `tests/playerPanels.test.cjs`,
  `tests/playerFullscreen.test.cjs`.
- The player's «Серии» and E open the host's list: the host adds `picker` to
  `PLAYER_EPISODE_NAVIGATION_STATE`, the player posts `PLAYER_EPISODE_PICKER_TOGGLE`. A new
  frame message type must also go into `isTrustedPlayerMessage`, or the host drops it.
  Shortcuts N, S and E join the old ones; letters and `<`, `>`, `?` are read by `event.code`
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
  the player `PLAYER_PRESENTATION { mini, fullscreen }`, and the cleaner's `.mre-mini` hides its dock, centre button, skip, settings and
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
- Full screen is the page's own: `togglePlayerFullscreen` puts the root element there and
  `:root:fullscreen #videoPlayerModal` (player.css) lets the stage fill it, so the title bar, lists, cards
  and windows stay over the picture and the next episode opens without leaving it. The player's button,
  F and a double click post `PLAYER_FULLSCREEN_TOGGLE` (a press inside a frame activates the page too).
  `publishPlayerPresentation` tells every player where it stands: after each
  `PLAYER_CONTROLS_VISIBILITY`, on `fullscreenchange` and when it is folded. A frame no
  page has spoken to takes its own full screen. The dialog's first focus is the picture, and keys pressed
  on the page while the player is open go to it (`bindPlayerShortcutForwarding`). The small window's
  button follows `paused`, and its row counts down to the next episode (`AutoNextCoordinator.onChange`).
  Tests: `tests/playerFullscreen.test.cjs`, `tests/playerFrameEndAndRestart.test.cjs`.
- VidLink and VidFast (`TmdbEmbedAdapter`: `DIRECT`, no frame greeting) have no episode menu: the frame's
  address (`/tv/<tmdb>/<season>/<episode>`, `readAddressEpisode`) names the episode for the resume, the
  reports and the end, and every episode is a new frame. They count as found at once, since nothing asks
  their sites.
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
  hides playlists behind its API, so neither has a quality before playing. Signal rules: the comment on `getSourceSignal`.
- Openings, credits, scenes after them and the rating card at the credits: `player/skip-marks.md`.
- The cleaner's `UPDATE_WATCHING_PROGRESS` carries the media's `duration`, and media under 90 s
  (`MIN_CONTENT_DURATION_S`, an advert) is never reported: its time was saved as the film's place.
- «Запомнить выбор»: `watchPrefs_<kinopoiskId>.rememberOff` (`WatchPreferences.remembers`,
  `patch({ remember })`); while off, source (`innerId`, `lastSource`), dub and quality are neither
  applied nor written, old ones stay. The frame asks with `PLAYER_SOURCE_LIST_REQUEST`, the host answers
  `PLAYER_REMEMBER_STATE`, the switch sends `PLAYER_REMEMBER_SET`.
- `answerSkipSegmentsRequest` answers «not episodic» for an `OPAQUE` source: it finds videos by
  title, and a database without a reference length would accept any video.
- `player-cleaner` keys local resume positions by the embed path in provider frames (without
  Cinemar's `/+…` segment, a token that changes on every load), by
  `token_movie` in Allplay frames (they all sit at `/`) and by `<html data-player-progress-scope>`
  on extension pages, never by the shared extension page path. Venom's `/?kp=` frames (Ex-FS)
  have no local key and resume only through the host's `RESTORE_PROGRESS`. The key includes season and
  episode and is fixed when the media's metadata loads. Videos marked
  `data-progress-owner="canonical"` (the parsers' own players) are restored only by `ProgressService`.
- Dubs in provider frames: Allplay's are the hidden `data-select` menus (`translationType1` for a
  series, `translationMovie` for a film; `translationMovieType` holds a film's cuts, shown as
  «Версия»), Venom's and PlayerJS's (Cinemar, `<button>`s) are found by dub vocabulary
  (`VOICEOVER_WORDS`); names are whitespace-collapsed. The viewer's press is kept in the frame's
  `localStorage` (`movieExtension_voiceover_<title scope>`, `/?kp=` frames by their KP ID) and
  pressed again once per title and episode when the film plays and that dub exists; never in a
  broadcast, never while a host episode request is in flight. The heuristics never run on
  extension pages, whose players publish `[data-player-voiceover-source]`.
- Sound and speed: one volume for every source, kept in the page's `movieExtension_videoVolume` (audible
  levels only, `SavedVolume`). A mute lives in `manager.playerMuted` while the page is open; the speed
  belongs to the title (`rate` of `WatchPreferences`, under «Запомнить выбор»). The page tells a frame
  `PLAYER_LEVELS { volume, muted, evenVolume, rate, rateLocked }` on `PLAYER_FRAME_HELLO`, `PLAYER_READY` and when a
  watch room begins or ends; the player answers the viewer's change with `PLAYER_LEVELS_SET`. A broadcast
  and a room play at 1× without a speed section; the room protocol itself stays timeline-only. A load
  resets `playbackRate` to `defaultPlaybackRate`, so `PlayerRateController` sets both.
- Providers mute a film started without a click in their frame (Allplay, Venom), although the
  embedding page lets it play sound. `PlayerVolumeController` gives the volume back once the film
  plays; when Chrome refuses (it pauses the unmuted film) it plays on muted until the next click or
  key. Only the viewer mutes (`userMuted`): a provider's mute or 0 is never kept, arrow keys start from
  `current()`, and a live broadcast keeps its muted start (`canRestoreSound`). Allplay mutes 5–20 ms after
  the player sets the volume, so `volumechange` is never ignored for a time after our own write; a `load()`
  drops a queued `volumechange` (VidLink), so the sound is checked on `loadedmetadata` and `playing` too.
