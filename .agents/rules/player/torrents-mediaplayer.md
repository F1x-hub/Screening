# Player and sources: torrents and the local MediaPlayer

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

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
  last progress as stale and hides rate, peer and ETA figures (a Downloads row also keeps only its
  disabled watch button); each poller has one token-guarded back-off owner.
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
  a newer request. In its rows `.dl-title` and `.dl-live` are `display: contents` on one grid, so
  the state tag that every poll rewrites stands beside the name; episode lines carry no tag.
