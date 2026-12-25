# Player and sources: torrents and the local MediaPlayer

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- `MediaPlayerService.js` is the only client of the optional local MediaPlayer. Pair through
  `com.movielist.mediaplayer` and keep only the device token; pass opaque short-lived `sourceId`
  values; revoke sessions when the player is destroyed; never delete a durable download on page
  close or on a setup change; never expose Jackett credentials, torrent locators or remote
  provider URLs to the extension. Retention belongs to the service (`/api/settings`), not to
  Chrome storage.
- Failures: the client throws `MediaPlayerServiceError(code)` and `MediaPlayerService.errorText(...codes)`
  finds the words in `media_service.<code>`; the service's own message is never shown. A new code needs
  both languages (`tests/mediaPlayerIntegrationContract.test.js`).
- Setup gate: enabling needs the Native Host's installation check (`detect_installation`, or
  `select_install_folder` and `verify_installation`) and `/api/capabilities` ready for torrent
  movies; failed readiness never enables torrent playback. Once set up, a silent service stays set up:
  `MediaPlayerService.isSetUp` (`ready`, or a transient error with a known installation) decides for the
  film page, `Navigation.isMediaPlayerSetUp` is the copy for the bar and Downloads (a test keeps them
  equal). The torrent picker also needs a TMDB identity. `mediaplayer:torrent` goes through
  `changeVideoSource` to the picker, never as a URL, and play/pause reuses the mounted video.
- A torrent that is still downloading is a growing EVENT playlist, which hls.js treats as live, so
  the player passes `startPosition: 0` and a retry before the first frame restarts at that
  position (`tests/torrentHlsStartBrowser.test.cjs`). Download progress and HLS-ready duration are
  separate, and 100% downloaded does not mean playable. Never claim AV1 without MediaSource
  detection. File and TV playback need `playback.fileSelection` and `torrents.television`; file IDs
  are stored per download, and an ambiguous episode is never guessed.
- Series: the service searches by title and year alone and answers with releases of any season.
  `TorrentEpisodes.js` reads seasons and episodes from their titles (`holds`: yes, no or unknown) and finds
  the episode's file in a release (`findFile`: null when it is ambiguous, then the viewer chooses). Later
  seasons and specials are searched without a year, which the service would take for the first
  season's; the page checks a release's year itself. A found list serves the whole season
  (`getTorrentSearchKey`): `sourceId` lives 15 minutes and resolves any episode.
- The next episode is `openTorrentEpisode`, which `playSelection` does not wait for: a copy on this
  computer, the same release, the same group's (`TorrentEpisodes.family`), else the panel with the
  reason. `prefetchNextTorrents` near an episode's end only searches: nothing is downloaded unasked.
- `openTorrentWindow(season, episode)` is the one way to open the player for a torrent: the window at
  once, then the saved place into the selection, unless something was chosen meanwhile. A routed copy
  waits for it (`placed`), a player folded to the corner only unfolds. `mountTorrentPlaybackSession`
  gives the video and the selection the same place, and none to another episode's file.
- Transport health is separate from download state: an outage never resets a download, shows the
  last progress as stale and hides rate, peer and ETA figures (a Downloads row also keeps only its
  disabled watch button); each poller has one token-guarded owner.
- `TorrentSourcePanel.syncTorrentVideoTimeline` publishes `video._mediaTimeline`, and
  `PlayerMediaControls.Timeline.describe` is its only reader
  (`node tests/torrentTimelineBrowser.test.cjs`). Releases and copies on the computer are polled, so
  their rows are drawn with `this.repaintRows`. Panel layout:
  `node tests/torrentModalLayout.test.cjs`.
- Torrent in «Кинозал»: `#torrentSourcePanel` lives in `#playerStage` over the picture.
  `torrentPanelView` is the wanted screen, `data-view` the shown one: the three picks, which hold their
  places while releases are awaited (`renderTorrentSources(…, { isAwaited })`), or «Все раздачи» /
  «Уже скачано». The copy of the chosen film or episode stands over both (`getTorrentPinnedCopy`).
  Search state `idle` means a copy from Downloads plays and nothing was looked for: asking for the
  releases starts the search. `closeTorrentPicker` cancels the request and monitoring, so once the
  video plays the panel only gets `.is-collapsed`; the torrent button expands it again. Escape
  asks `isTorrentPanelShown()`: a panel behind the film does not count.
- Whose request it is: `torrentRequestId` is one opening of the panel, `torrentSearchToken` one
  search, `torrentPlaybackGeneration` one start, and a stream belongs to its `torrentPlaybackSession`
  alone, so a closed panel never takes a film away. `torrentPrepSourceId` marks the release that gets
  ready; until its video is there the former film plays on, and giving the start up makes the former
  release the current one again.
- MediaPlayer prepares a film from its beginning and cannot start elsewhere: a saved place further on
  is awaited (`getTorrentAwaitedPlace`), the card counts what is ready and offers the beginning, and
  the viewer's own ▶ means the same. Its sessions live in memory, an hour from the last use: a 404 is a
  forgotten session (`renewTorrentSession`), any other failure is silence, told only when the film
  stands (`syncTorrentOutageNotice`). `replaceTorrentSession` serves a renewal and another dub: the
  old player goes on from its buffer until the new session has the place.
- What the viewer waits for stands over the picture, not in the closed panel: the preparation card
  while a video gets ready, `syncTorrentStageCard` on an empty stage, a notice while a film plays. A
  release that failed empties the stage (`dropTorrentPlayer`). These cards never start another source by
  themselves. Tests: `tests/torrentSeries.test.cjs`, `tests/torrentEpisodes.test.cjs`.
- «Скачано N%» (`#torrentDownloadPillGroup`, `syncTorrentDownloadPill`) shows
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
  a newer request. A series row plays `Model.copyToWatch`: the episode stopped on, after a finished
  one the nearest later copy. In its rows `.dl-title` and `.dl-live` are `display: contents` on one grid, so
  the state tag that every poll rewrites stands beside the name; episode lines carry no tag.
