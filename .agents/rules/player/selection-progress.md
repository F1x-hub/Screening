# Player and sources: selection and progress

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- `PlaybackController` (with `PlaybackSelection`, `PlaybackRuntime` and `AutoNextCoordinator`)
  owns host playback state and is the only writer of progress. Movies have `null` season and
  episode; Season 0 is valid and never leads into Season 1.
- Explicit selections (`SEASONS_TAB`, `RESUME`, `NEXT_EPISODE_HERO`, `PLAYER_PROVIDER_PICKER`)
  override stored progress and preloaded state in `handleWatchClick`, `mountPlayer` and
  `SeasonvarParser`; a preload of another season is refetched for the requested one. A provider
  switch keeps the canonical season and episode (`source: 'PROVIDER_SWITCH'`), and the
  `PLAYER_READY` and `EPISODE_CHANGED` listeners check `isExplicitSelection`.
- `WatchActions.handleWatchClick` decides what follows a finished episode by the whole film
  (`wholeFilm`, at most 2.5 s): a copy may be older than the next episode.
- `PlaybackController.getSelection().initialTimestamp` is where a source mounted now has to start:
  the viewer's current place once the media got to its start (`hasReachedStart`), the given one
  until then, 0 after the end and in a broadcast. So a switch of source, dub or torrent needs no
  place of its own; `forgetPosition()` is «С начала». A source given a place of a minute or more has
  20 s to get there (`_isOwnPlace`): nothing it reports earlier is saved. Frame-style reports are
  ignored while the controller follows a connected video itself. `close()` ends the auto-next
  countdown and keeps the place.
- «Смотреть» / «Продолжить» starts what the button names; a selection made before the player was
  closed counts only with `handleWatchClick({ keepSelection: true })` (an episode picked on the page,
  a new search for sources). A linked episode and a torrent take their place from
  `savedPlace(movie, season, episode)`. Test: `tests/playbackProgressEpisodeIdentity.test.cjs`.
- An episode chosen while a player is open (`playSelection`) moves it in place where the adapter can
  (`NATIVE_BRIDGE` or `supportsInPlaceSelection()`); everything else, a source's card included, goes through
  `changeVideoSource`, which brings the retry, the other sources and the metrics. A torrent goes on by
  `openTorrentEpisode`, which is not waited for. `PlayerLocale.episodeName(season, episode, title)`
  names an episode in the player: «Сезон 1, серия 2», with a title «S1E2 · Шторм», season 0 «Спецвыпуск 3».
  The title is `getEpisodeTitle`'s, empty for a bare number («5 серия», `isBareName`) and for a source
  that counts the season in its own way. The page never calls
  `PlaybackController.switchProvider`, and a choice overtaken by a newer one changes nothing. Seasonvar looks
  an episode up by the item's own number (`findEpisode`), by its place only when the item has none.
  Tests: `tests/providerEpisodeLayout.test.cjs`, `tests/seasonvarEpisodes.test.cjs`.
- After an async `ProgressService.getProgress()`, revalidate film, frame, source request and
  `PlaybackController.selectionVersion` before sending `RESTORE_PROGRESS`. Progress writes are
  throttled to 15 s and flush at once on pause, end, provider switch, episode navigation (old
  episode first), close and destroy. Opaque mounts never overwrite progress with 0, and a report
  without an episode is saved under the canonical one, never with a null season or episode. A
  new episode starts at its selection's `initialTimestamp` (0 when it has none) once the old
  position is flushed; an explicit choice (picker, seasons tab, arrows, hero next, auto-next)
  writes that start at once (`_saveSelectionStart`, not for `OPAQUE` sources or broadcasts). A
  film's progress has no season or episode, even from a provider serving it in parts. Provider frames report every 30 s (between
  those every 5 s with `live: true`: the time is taken, nothing is stored), and at once on pause, on a settled
  seek (1 s) and on `pagehide`, but not before 5 s of playback (a pause there must not replace
  the position being restored). `RESTORE_PROGRESS` carries the stored `timestamp` (films
  too; 0 once completed) or, for an explicit selection, its `initialTimestamp`; the cleaner
  seeks the content video once (−10 s), only on the named episode, within 3 min, before 20 s
  were played and when the local resume is not already within 20 s. `tellStartPlace` sends it on
  `PLAYER_FRAME_HELLO` too, before the video loads: a provider's player keeps a place of its own (Collaps,
  VidFast), and Chrome then reports `played` from 0 to it, so `playedSeconds` is capped by the time
  since the metadata. The frame's own place is only for a media the host gave none.
- `ProgressService.saveProgress` runs only the newest queued write of a title. A dropped write
  that carried `completed: true` hands it to the write that replaced it, for the same season and
  episode only (`_droppedCompletions`); test: `tests/progressCloudSync.test.cjs`.
- Progress is shared with the Android TV app through `watchProgress/{uid}_{kpId}`: one document
  per title with only the current season, episode and seconds (no per-episode history),
  overwritten on an episode change. `ProgressService.saveProgress` sends it after the local
  write (an unchanged position is skipped); `getProgress` takes a newer cloud copy (at most
  2.5 s of waiting; one read serves a title for 20 s), `getAllProgress` and Home's «Продолжить» take all of them through
  `syncAllFromCloud()`. The newer server `updatedAt` wins over the local `updatedAt`, and a 0
  never replaces a real position of the same episode. Test: `tests/progressCloudSync.test.cjs`.
- Adapters declare `progressConfidence`: what plays in the page's own video is `RELIABLE` (Seasonvar,
  AnimeGo, AniLiberty, AnimeVost, DreamCast, Kodik, torrents), KinoGo and Ex-FS `PARTIAL`,
  Rutube `OPAQUE`. Completion needs `RELIABLE`: 90% for
  content over 120 s, a real `ended` below that. Auto-next also needs direct season/episode
  support, `supportsEnded` and a real `ended`, and any lifecycle change cancels its countdown.
  The one `PARTIAL` path: a native-bridge frame (Alloha, Collaps, KinoGo, Ex-FS; not Veoveo)
  or VidLink/VidFast, whose cleaner, in canonical mode and with no host request in flight, sees the host's
  confirmed episode end (`ended`, or the last 3 s of more than 120 s) posts
  `PLAYER_EPISODE_ENDED` once per loaded episode; `PlaybackController.handleFrameEpisodeEnded`
  takes it only for the active source and the canonical episode (never a film, a
  broadcast or a watch room) and marks the runtime `endedSignal: 'FRAME_CONFIRMED'`, which
  `canAutoNext` accepts in place of `RELIABLE` + direct support. A seek back
  (`PLAYER_EPISODE_RESUMED`) or any episode change undoes it, and the provider's own move to
  the next episode (`EPISODE_CHANGED`) cancels the countdown, so nothing switches twice. A
  frame-reported end is not a completion: no `completed`, no EpisodeHistory. Tests:
  `tests/frameEpisodeAutoNext.test.cjs`, `tests/playerFrameEndAndRestart.test.cjs`.
  Only reliable completion writes `EpisodeHistoryService` by itself; the others need the manual
  toggle.
- Openings and credits («Пропустить заставку», «Следующая серия»): `player/skip-marks.md`.
- Resume on Movie Details: the hero's main button says where it starts
  (`getHeroWatchState`: «Продолжить · S2E3», «Продолжить с 1:12:30» for a film's position of
  at least `HERO_RESUME_MIN_S` (60 s), else «Смотреть»), and
  «С начала» / «Серию с начала» under it restarts the film or that episode. A restart waits in
  `pendingPlaybackRestart` and reaches the player as `PLAYER_RESTART` instead of
  `RESTORE_PROGRESS` (before `PLAYER_START`), or in place when the title already plays; the
  cleaner then seeks to 0, drops its local position and skips every resume for 3 min. A
  resumed position comes back as `PLAYER_RESUMED` (or the controller's `onTimestampResume`)
  and shows «Продолжаем с … · С начала» over the player for 6 s (`#playerResumeHint`), never in
  a broadcast or room. Test: `tests/movieDetailsHeroContinue.test.cjs`.
- «Watched through» is one rule for every page, `ProgressService.isWatchedThrough(progress, length)`:
  an episode marked completed, at 90% or within the last 3 min (capped at 15% of it); a film at 95%
  or in the same tail (90% when it is marked, so one watched again shows its own place); content of
  2 min or less only by its mark. `isFilmOver` leaves a finished film out of «Продолжить» on Home,
  Bookmarks and Profile; Downloads has no length but the record's. An episode watched through
  makes `resolveWatchTarget` move on like a completion (`NEXT_AFTER_WATCHED`, from 0). Length:
  the progress `duration`, else the catalogue runtime the page passes
  (`getEpisodeRuntimeSeconds`, re-checked when the season loads); with neither, or no known next
  episode, it resumes. A next episode announced but not out (`movie.nextEpisode` in the future)
  gives `NEXT_NOT_RELEASED`: the hero says «Пересмотреть · S1E9» and plays it from 0. This is a
  resume target only: it writes no `completed` and no EpisodeHistory. Home, Profile and
  Bookmarks show the stored episode as is (they have no season metadata); the play button of
  Bookmarks opens the next one.
- Released episodes (`getReleasedSeasons` / `getReleasedEpisodes`, `isAirDateReached`): a
  date-only air date counts from the start of that local day; undated episodes after the last
  aired dated one are placeholders; summary seasons are capped at TMDB's last aired episode and
  `nextEpisode`, and regular seasons with nothing out are dropped (Season 0 only when its
  premiere is ahead). The page reads the catalogue through `getReleasedMovie()` (picker, arrows,
  auto-next, watch target) and keeps `selectedMovie.seasons` complete so an episode appears on
  its air day. TMDB's `lastEpisode`/`nextEpisode` lag behind a season's own dates (two episodes
  on one day): `settleEpisodeRefs` corrects them from every loaded season, and the page applies
  it through `settleEpisodeDates` / `applySeasonDetails` (`SeasonsBrowser.js`), so call that
  after loading a season instead of only redrawing. `MovieDetailsManager.resolveAdjacentEpisode` only applies the provider layout and
  calls the shared `resolveAdjacentEpisode`; VM harnesses that call it must load
  `PlaybackSelection.js` first. Test: `tests/episodeReleaseContinue.test.cjs`.
- The episode picker («Серии», `#playerEpisodesListBtn`) and dialog toggles react to `click` only:
  with `mousedown` the press opens and the following `click` closes. Picker clicks go through
  `playSelection()` with error handling. Capability methods (`supportsEpisodePicker()`,
  `supportsDirectSeasonEpisode()`, `getSelectionMode()`, `applySelection()`) decide whether it
  shows; Seasonvar is `DIRECT`, while KinoGo and Ex-FS use the host picker through
  the versioned `APPLY_PLAYBACK_SELECTION` bridge. In-place switches trust only the typed result
  of `PlaybackController.applySelection()` and never assume an opaque provider switched. A
  catalogue Season 0 is listed as «Спецвыпуски» only while a torrent plays: no online source has
  specials (`WatchActions.refuseSpecialOnline` says so and offers the torrents), and a special is
  written into the progress only once it plays (`_saveSelectionStart` skips it).
