# Player and sources: HLS and native video

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- Extension-owned `<video>` elements create hls.js only through `HlsPlaybackFactory`, whose
  `DEFAULT_HLS_CONFIG` holds the quality and buffer defaults; do not set them per call site. Quality
  is not capped to the player's size; where qualities are separate streams `watchStalls` moves between
  them after the first frame. Down (`onPersistent`): two 2.5 s stops in 2 min, one 8 s stop or 15 s
  stopped in the window, counted from the last step. Once that returns `false` (lowest or chosen quality,
  or no ladder: the shared HLS mount, Seasonvar), one stop of 20 s from its start or the last step
  or 20 s stopped in 2 min calls `onStuck` once, and the parser fails the stream
  (`_handleStreamFailure`) so the page moves on at the same
  moment. Up (`onSmooth`): 3 min of visible play without a stop, with as much of the film left;
  `betterStream` wants 1.3 of the bandwidth the better stream takes and fewer than two failures of it in
  this episode, and one that fails gives way to the stream that played. The viewer's pause, seeks and
  a hidden page never count. A watcher rebuilt for another quality of the same film passes
  `started: true`; `holdPicture` leaves the last frame on the screen until the new stream has its own.
- `NativeStreamParser` is the common middle of AniLiberty, AnimeGo, AnimeVost and Kodik, whose every
  quality is a stream of its own: the dub and quality kept for the title, the hidden lists the player's
  menu reads (`fillMenuList`, `qualityEntries`), the ladder and the swap in place (`swapNativeStream`,
  which takes over from the shared mount's watcher). What a newer choice superseded changes nothing
  (`_streamSwapToken`). A dub without the current episode is a
  notice over the film that goes on, never a card and never another episode.
- The shared mount (`BaseParserService.renderPlayer`) takes sources of type `iframe`, `video` and `hls`
  only. A parser with a page's own player passes `pageVideo: 'film' | 'series'`, which writes
  `data-progress-owner="canonical"` into the `<video>`'s markup. It has to be there at once: the cleaner's
  observer sees the element before the parser goes on, and a video without the mark gets the cleaner's own
  place, one per title, so another episode began where the last one had stopped.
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
- There is one quality selector, in the `player-cleaner` settings menu: labels come from
  `level.height`, «Авто» restores adaptive bitrate, and quality never syncs through a
  watch room. In provider frames it lists Allplay's hidden `[data-allplay="quality"]` buttons
  (no automatic mode), PlayerJS's levels through the guard's hidden `[data-player-quality-source]`
  list, and Venom's DOM rungs renamed by the real heights the guard publishes in
  `<html data-movie-extension-quality-heights>` (only when rungs and heights pair up). With
  nothing to choose (Allplay shows no quality buttons when its master playlist has one stream,
  e.g. «Подержанные автомобили», KP 7118: 592×320 only, on Alloha and KinoGo alike) the section
  names the playing height (`playingQualityLabel`: «320p · единственное»), not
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
- «Диагностика плеера» (`PlayerDiagnosticsPanel.js`) draws those counters as a table, one row a source.
  `PlayerMetrics.SOURCES`, `TYPES` and `REASONS` are the one vocabulary: what is not in them is not
  shown, so a new source or reason goes there first (and its words to `AdminDiagnostics.js`).
- What is known of a failure travels beside its reason as `facts` (`httpStatus`, `detail`) from
  `sourceFailureFacts()` to `resolveFail` and `fallback`, and from `noteSearchFailure()` to `searchFail`.
  Only `PlayerDiagnostics.failureFacts()` makes them: the site's name, never an address or a key.
  They go to «Диагностика», not to the local counters.
- `SourceHealthReport.js` (Movie Details) sends once a day, signed in, yesterday's
  `PlayerMetrics.dayCounters()` summarized per provider (`ok`, `fail`, `searchFail`, `fallback`,
  top reasons) and the version to `sourceHealthReports/{day}_{random}`: no user, film, title or
  address. The rules accept only that shape from approved users, nothing can be updated, and
  only admins read it (admin «Firestore» pane, «Здоровье источников за 7 дней»). Keep the
  provider list in the rules and `SourceHealthReport.PROVIDERS` the same.
- Subtitle appearance (`movieExtensionSubtitleAppearanceV1`) is local only and never changes track
  selection or room state. YouTube trailers play through the HTTPS wrapper
  `public/player/embed.html` on Firebase Hosting, which avoids embed errors 150/153.
- «Ровная громкость» (`PlayerEvenVolume` in `PlayerMediaControls.js`, every source): Chrome gives Web Audio
  the element's sound after its volume, so the levelling undoes the volume first and puts it back after.
  An element can be taken by Web Audio once and then sounds only through that context: `release` suspends
  it and `apply` resumes it, never close it. It lifts quiet scenes and lowers loud ones (24 dB apart become
  7); a voice under music that plays at the same time it cannot bring out. Test: `playerEvenVolume.test.cjs`.
