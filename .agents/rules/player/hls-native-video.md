# Player and sources: HLS and native video

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- Extension-owned `<video>` elements create hls.js only through `HlsPlaybackFactory`, whose
  `DEFAULT_HLS_CONFIG` holds the quality and buffer defaults; do not set them per call site. Quality
  is not capped to the player's size; `watchStalls` steps down where qualities are separate streams.
  It is a ladder after the first frame: a step down (`onPersistent`) on two 2.5 s stops in 2 min,
  one 8 s stop or 15 s stopped in the window; once that returns `false` (lowest or chosen quality,
  or no ladder: the shared HLS mount, Seasonvar), one stop of 20 s from its start or the last step
  or 20 s stopped in 2 min calls `onStuck` once, and the parser fails the stream
  (`_handleStreamFailure`, HDRezka `HDREZKA_PLAYBACK_STALLED`) so the page moves on at the same
  moment. The viewer's pause, seeks and a hidden page never count. A watcher rebuilt for a lower
  quality of the same film passes `started: true`; AnimeGo's ladder replaces the shared mount's
  watcher (`_movieExtensionStopStallWatch`).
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
  HDRezka has its own `hdrezka` profile (CDN hosts under `stream.voidboost.one`); its signed URLs
  stay in memory, cached descriptors hold only the public film page, and access challenges need
  the user's open-site or retry action. Only the HDRezka homepage loses its X-Frame-Options, and
  only for extension-initiated subframes; a temporary background tab is shared and closed after
  1.5 idle seconds, while tabs the user opened or focused are left alone.
- There is one quality selector, in the `player-cleaner` settings menu: labels come from
  `level.height`, «Автоматически» restores adaptive bitrate, and quality never syncs through a
  watch room. In provider frames it lists Allplay's hidden `[data-allplay="quality"]` buttons
  (no automatic mode), PlayerJS's levels through the guard's hidden `[data-player-quality-source]`
  list, and Venom's DOM rungs renamed by the real heights the guard publishes in
  `<html data-movie-extension-quality-heights>` (only when rungs and heights pair up). With
  nothing to choose (Allplay shows no quality buttons when its master playlist has one stream,
  e.g. «Подержанные автомобили», KP 7118: 592×320 only, on Alloha and KinoGo alike) the section
  names the playing height (`playingQualityLabel`: «320p — другого источник не даёт»), not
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
- `SourceHealthReport.js` (Movie Details) sends once a day, signed in, yesterday's
  `PlayerMetrics.dayCounters()` summarized per provider (`ok`, `fail`, `searchFail`, `fallback`,
  top reasons) and the version to `sourceHealthReports/{day}_{random}`: no user, film, title or
  address. The rules accept only that shape from approved users, nothing can be updated, and
  only admins read it (admin «Firestore» pane, «Здоровье источников за 7 дней»). Keep the
  provider list in the rules and `SourceHealthReport.PROVIDERS` the same.
- Subtitle appearance (`movieExtensionSubtitleAppearanceV1`) is local only and never changes track
  selection or room state. YouTube trailers play through the HTTPS wrapper
  `public/player/embed.html` on Firebase Hosting, which avoids embed errors 150/153.
