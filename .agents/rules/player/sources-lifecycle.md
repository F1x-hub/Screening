# Player and sources: sources and lifecycle

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- Parse provider pages with `this.parseHtmlDocument(html)` (`BaseParserService`), not a bare
  `DOMParser`: it drops `on*=` attributes first. Chrome logs every inline handler as two CSP
  violations while DOMParser reads a page (nothing runs), and KinoGo, Ex-FS and Seasonvar pages
  filled the extension's error list with hundreds of them per movie page.
- Never rewrite the `User-Agent` of provider or CDN requests. Alloha's stream CDN
  (`userplay.live`, `play-revers.live`, `reserve-stream.com`, links from
  `<frame host>/bnsi/movies/<id>`, also behind KinoGo's and Ex-FS's Allplay frames) does not
  care about the Chrome version: on 2026-12-01 one manifest answered 200 to Chrome 140, 150,
  156, 158, 160, Edge and Firefox strings and 403 to exactly `Chrome/157.0.0.0` and
  `Chrome/158.0.8127.38`, the two strings a session rule of ours (5080, removed) had been
  sending that day; `Chrome/158.0.0.0`, refused in the morning (the reason for that rule),
  passed again in the evening. So it refuses single User-Agent strings for a while (per
  address, it seems; what sets it off is not established), and a rewrite only moves the
  viewer onto a string that gets refused next: with the rule every Alloha and KinoGo film
  failed, without it they play. It does need the `Origin` the link was issued to (the
  frame's own). When every Allplay mirror returns 403 and wraps around, `provider-ad-guard.js`
  (`watchAllplayForbiddenLoop`) stops playback and dispatches `movie-extension-source-blocked` ->
  `player-cleaner` `PLAYER_SOURCE_STATE (reason: cdn-forbidden)` so `WatchEntryPage` fails over
  immediately and `PlayerSources.silenceDeadPlayerFrame` removes the looping iframe on terminal
  failure; that is the whole answer to a refusal. `provider-ad-guard.js`
  (`watchAllplaySeekRecovery`) also nudges `hls.startLoad` at 4 s and `hls.recoverMediaError()`
  at 9 s when an Allplay video stalls after a seek. `BaseParserService.renderPlayer` and
  `PlayerSources.getSourceProbeJob` skip known-failed `.ws` balancer embeds
  (`BalancerDomains.isKnownFailedUrl`) and session-failed embed hosts
  (`BaseParserService.noteFailedEmbedHost` / `isEmbedHostFailed`, 3 min TTL, set on Alloha `5xx`,
  in-frame `provider-http-error` `5xx`, and `cdn-forbidden`, cleared by `restartWatchSearch()`).
  `player-cleaner` detects static HTTP `5xx` gateway errors (`500`/`502`/`503`/`504`/`520`–`526`)
  and `404`/`410`/`422` stubs (leaving challenge pages and mounted videos alone) and posts
  `PLAYER_SOURCE_STATE (reason: provider-http-error)` at 750 ms / 1800 ms so `WatchEntryPage` fails
  over immediately and `PlayerSources.silenceDeadPlayerFrame` removes the dead iframe.
  `KinogoParser` demotes mirrors whose embeds fail (`demoteMirror`, 10 min session cooldown) and
  proactively switches from a mirror whose embeds are all unhealthy to an independent mirror
  (`kinogo.film` → `cinemar.cc`); test: `tests/playerHttpErrorAndSpof.test.cjs`. `getVideoSources`
  starts an absolute page URL on its own origin, since independent mirrors have their own paths;
  only a bare path starts on the saved active mirror (`tests/kinogoVerificationReport.js`). To find the cause
  of a 403, vary one thing at a time on one fresh manifest address fetched from Node (`User-Agent`,
  `Origin`), including strings never used before, and keep it to a few requests: two «fixes» were
  built on a single passing string.
- `getPlayerType()` is a preference, not a filter. Sources stay in `WatchSourcePolicy` order, deduplicated
  by URL, with shared in-flight discovery. `getVideoSources()` accepts absolute HTTP(S) URLs only;
  title resolution happens earlier, in `parser.search()`.
- Selection requests carry monotonic IDs and only the latest may commit. Movie Details keeps one
  parser-player registry per film and disposes it when the film changes; one player is active in
  the DOM, and orphan `player-preload-*` containers are purged.
- `PlayerSourceLifecycle` owns the loading, ready, error and unavailable UI for every flow. After
  its timeout (5 s) a late load still reports `ready`, so the 5 s grace fallback
  (`scheduleTimeoutFallback`, which then counts `resolveFail` `stalled`) never replaces a source
  that plays; during the grace an automatic run shows «Источник не отвечает. Пробуем «X»…»
  (`busy`, no buttons) instead of the error card. Chrome loads no media for a hidden page that
  has played nothing, so the lifecycle timeouts do not run while the page is hidden.
- A frame's `load` does not prove that its site opened: Chrome's own error page fires it too. Where the
  manifest runs the player's scripts (`carriesPlayerScripts`, or the balancer's new domain)
  `watchIframe` gets `greets`: `ready` is the first `PLAYER_*` message (`PLAYER_FRAME_HELLO` ends the
  cleaner's synchronous body, before `load`), and a `load` followed by 1 s of silence is
  `provider-unreachable`. `_replaceSilentFrame` then goes to the parser's next address or fails the
  source; only on a domain the manifest does not name it first asks for access, or registers the
  scripts again and mounts once more. Other frames (Veoveo) keep their `load`.
- A source that lacks the asked episode or season never plays another one under its name. The parser
  draws `showMissingEpisode` (`unavailable`, reason `episode-unavailable`) and answers `false`; the page
  remembers it until `restartWatchSearch` (`noteEpisodeMissing`), counts no failed start and switches
  nothing, so the first or the picked source keeps its card. An automatic run passes such a source by and
  says so, its end tells «no episode anywhere» from «nothing started», and «Попробовать другой источник»
  skips it. An episode list that does not load is `showLoadFailure`, an ordinary failed start.
- The availability check (`probeSourceAvailability`) is remembered by film and by what the film is looked
  for with (`sourceQuery`: titles, year, type, TMDB number). Other data ask again: parsers answer the
  same questions from memory, found sources stay in the list, and whoever waits gets the later verdict.
- Watch start: `resolveWatchSource` starts as soon as no pending source could outrank the best one
  found, at most 2.5 s after the first source is found and 10 s in all; each answer wakes it
  (`onSourceAnswer`). The window opens before the position is read, and closing it ends the press
  (`watchActivationPending`): nothing starts behind the page, and «Смотреть» works again at once. With the availability
  check already running, a cold `handleWatchClick` does not also wait for
  `startProgressiveSourceDiscovery().firstSources` (it fills the list in the background), and
  `probeOne` asks both titles at once. No source ends in `showNoWatchSource`, never in a
  spinner: film or series text, or «Источники не ответили…» when `navigator.onLine` is false or
  every probe threw or timed out (`sourceProbeAllFailed`); its «Повторить» is
  `restartWatchSearch()` (caches, probe and failed set cleared). VidSrc was removed on
  2026-11-27; a `vidsrc:` source saved before that starts nothing. A cold `handleWatchClick`
  releases the first source that is safe by parser priority and lets slower providers finish in
  the background; a lower-priority result never overrides an explicit choice. Provider frames
  fetch nothing until the host sends `PLAYER_START` (on `PLAYER_READY`, outside broadcasts and
  watch rooms).
- A loaded frame is not a working source. For `PARTIAL` adapters (KinoGo, Ex-FS, Collaps,
  Alloha) `PlayerMetrics` counts `resolveOk` only on the frame's `PLAYER_PLAYBACK_STARTED`
  (the content video advanced 1 s, duration not under 90 s), and `armPlaybackConfirmation`
  gives up a source with `no-playback` after the provider's own limit
  (`WatchSourcePolicy.startLimitFor`: p95 of its start ×1.5 within 12–20 s, 15 s without three
  measured starts; frames record their start as approximate TTFF) from the frame's load or,
  restarting the clock, `PLAYER_START`: a frame showing only a notice builds no video and never
  sends `PLAYER_READY`, so the start alone would leave it unwatched (paused while hidden, at
  least 15 s after a click in the frame; `PLAYER_START_PROGRESS`, an advert or the film
  buffering while it tries to play, keeps 10 s left up to 120 s; the element is silent until its
  first fragment is whole, so `provider-ad-guard.js` (`reportStreamLoading`) also reports that
  fragment's bytes, else a slow connection loses every source); a later start puts it back to
  `ready`. The watch is keyed by `season:episode`: another episode in the same frame is
  confirmed afresh, and failing that the run moves on with the same episode. After a confirmed
  start the frame reports `PLAYER_PLAYBACK_FAILED` (`media-error`, `source-emptied` from the
  cleaner; `playback-stalled`, see below), accepted once per start; the page puts its position
  into `initialTimestamp` and the run moves on. The cleaner also reports a region or country
  notice as `region-blocked`. `OPAQUE` frames keep their load event as the signal.
  `WatchSourcePolicy.select()` lets a remembered source (`preference`, `last`) win only while
  its health is not below 0.3; room and explicit choices always win. `lastSource` is saved only
  for a viewer's pick or a confirmed start (`rememberStartedWatchSource`), never per attempt.
- The automatic run (`handleWatchSourceFailure`) switches only to sources that report their
  start (`isReportingWatchSource`: `PARTIAL`, `RELIABLE`); when only silent ones are left
  (Veoveo, Rutube, YouTube, address sources) it ends in one summary, «Ни один источник не
  запустился», offering them by name, the torrent where it plays, and `restartWatchSearch()`;
  `setPlayerSourceState` then draws no card of its own over it or over a switch in progress. A
  failure reported while the run is switching is queued (`run.pendingFailure`) and handled
  after the switch. Failures are kept per title for the page session (`watchFailedSources`):
  «Попробовать другой источник» skips them, a later confirmed start clears one.
- Order of sources: `WatchSourcePolicy.ORDER` holds a best-first list per kind of title
  (`film`, `series`, `anime`; an anime film counts as anime), taken from the live check of
  2026-11-30. `rank()` sorts by it: Veoveo always last, then sources known bad for this viewer
  (health below 0.3) behind the rest, then the list, then health. Then picture: a source that
  played a clearly better picture of this title (`SourceQualityMemory`, see «HLS and native
  video»; ≥700p and ≥1.4× the other, both capped at 1080p) moves just ahead of the first worse
  one, never past Veoveo or into the known-bad group; an unmeasured source keeps its place. In
  `select()` the automatic `last` source gives way to such a source; `preference`, room and
  explicit choices do not. The source buttons use the
  same list (`orderProviders()` in `populateSourceSelector`, without the picture rule); the registry order in
  `parser-init.js` only places providers the list does not name. Change the list, not the
  registry, when a source gets better or worse.
- Parser caches never store an empty source, episode or season list as a success. Do not add an
  HTTP preflight before mounting cached embeds: stale ones recover through the lifecycle and
  `forceResearchSources()`. `ParserRegistry.searchAll()` callback options (`onResult`) never
  reach a provider's `search()`. Seasonvar preloads go through `cachedSearch()` and its bounded
  caches, so overlapping work makes one physical request; it resolves the page of the selected
  season (`effectiveSeasonUrl`) and publishes `SEASONVAR_PLAYBACK_STATE` instead of the cleaner
  reading its DOM. Its list has no years, so other words after a title mean another show, unless they are
  the name of one of the show's seasons (`seasonNames` of `bestMatchOptions()`, a part of the cache key).
  KinoGo must not substitute a trailer for a missing film.
- Search outcomes (`cachedSearch`): `null` from `search()` is "no such title" and is cached
  3 min (`PARSER_SEARCH_MISS_TTL_MS`, not while `accessRequired`); a thrown error is a broken
  provider, never cached, and written to `PlayerMetrics` as `searchFail` with a reason
  (`classifySearchFailure`: http/timeout/network/markup/parse/token; access checks are not
  failures), at most once per parser per 10 min. Parsers must throw, not return `null`, on a
  failed request or a page they no longer read (Seasonvar rethrows, KinoGo throws when every
  mirror failed, Ex-FS throws `markup` on a first page without DLE markup). `WatchSourcePolicy`
  health counts `searchFail` as a failed attempt. Every Movie Details caller passes the same
  search options (`mediaType`, `kinopoiskId`, `seasonNumber`, `altName`; `searchBestMatch` where
  a parser has it) so they share one entry.
- Parsers with `persistentSearchTTL` (Ex-FS, AnimeGo, Seasonvar: 12 h) keep found pages
  in `chrome.storage.local` `parserSearchCacheV1:<id>` (newest 150, keyed by the search cache
  key), only plain labels and the page address (`toStoredSearchResult`: no token, signature or
  expiry parameters); a stored result is used only before `clearCache()` on that page, and a
  miss after it forgets the entry. KinoGo and the Kinopoisk-ID balancers never persist (mirror
  and token addresses).
- Balancer domains: the Venom balancer behind KinoGo and Ex-FS moves between domains, and a domain
  it left answers 422. `BalancerDomains` rewrites addresses, follows its `actualize.js` and
  registers the manifest's frame scripts for a domain the manifest does not name
  (`attachFrameScripts`, before the address is used). Host permissions and the static Referer rules
  cover the `.ws` zone; outside it the rules are dynamic (IDs 5200-5299) and access is asked by a
  click. A domain named in the manifest must not be registered as well: the cleaner would run twice.
  The domain is also learned from where a site loads the script (`noteScript`) and from a printed
  address (`adopt`, only when that page names its own host and VenomPlayer). `actualize.js` can
  name a domain that already answers 422 (corevia.ws on 2026-11-30, while nextembed.ws from its own
  list played): its list is what it rewrites, not what is dead. A 422 marks the domain `failed`
  (12 h, stored); `recover` (embed check, Collaps) reads the script again and, if it still names a
  failed domain, asks the same path of at most five `.ws` domains, hosts the sites printed
  (`noteHost`, `learned`) first; the first VenomPlayer page for its own host becomes current.
  A failed domain is never taken back from the script, nothing is rewritten onto it, and while the
  current one is failed a printed address on another known domain is kept and adopted.
- Sources asked by Kinopoisk ID: `KpBalancerParser` registers `collaps` (the same Venom balancer,
  `/embed/kp/<id>`, no token), `alloha` and `veoveo`; `KpBalancerAdapter` serves all three. The ID
  reaches a parser as `options.kinopoiskId` from every Movie Details search, their search cache is
  keyed by it (`getSearchCacheKey`), and a name never stands in for it. Collaps and Alloha open
  the frames Ex-FS and KinoGo open (native bridge, `PARTIAL`); Veoveo's frame has no extension
  scripts and plays its own adverts (`OPAQUE`, ranked after the other sources). Alloha answers
  only a request that names a site, so its Referer rule (109) also covers the page's own
  `xmlhttprequest`, and its frame address is rebuilt around the film's `token_movie`, which the
  cleaner keys resume positions by. Like every Allplay frame it is opened on the episode by its
  address (see «Native provider frames»), and its adapter declines any other episode in place,
  even in a frame whose address names none. Alloha's and Veoveo's partner tokens
  are built in and kept in storage (`kpBalancerAccessV1`); `KpBalancerAccess.ask()` renews them
  from the aggregator's list (`p.linkpp.ink/api/players`) only after a balancer's 404 (Veoveo:
  200 with an empty page, its answer to a refused token; still refused → `searchFail: token`),
  at most once a day, and takes only hosts the manifest already covers. That aggregator's network
  (kinopoisk.cx, troutcdn, linkpp) blocks an address for about half an hour after one request
  that does not look like a browser's: never reach it from a test, a script or a server.
- Provider players never adapt by themselves: `provider-ad-guard.js` makes Venom start at its highest quality,
  seeds Allplay's saved one, puts Cinemar's PlayerJS (page `Hls`, hooked on `attachMedia` above
  the preview bridge's accessor) on its highest level, disables WebRTC, and lowers a step on
  stalls (its `watchStalls` and `qualityLadder`, the rules of `HlsPlaybackFactory`, up again too when the
  measured speed holds the better one; an unknown bitrate or speed is never climbed to, and a
  `loadstart` begins the counts anew; Venom's film counts also inside the cleaner's
  `.native-player-wrapper`, outside Venom's container). At the
  lowest or a chosen quality a lasting stall dispatches `movie-extension-playback-stalled` on the
  document; `player-cleaner` answers it with `PLAYER_PLAYBACK_FAILED` (`playback-stalled`, once
  per start), and the page continues on the next source. A quality the viewer pressed (Venom's own key, `movieExtension_qualityChosen` for
  Allplay, `movieExtension_qualityHeight` for PlayerJS, `qualityChosen` in WatchPreferences) is
  never changed, and an automatic choice is never saved as one.
- Venom names audio tracks from `source.audio.names` by position only, and some balancer lists
  belong to another release («Мстители», KP 263531). `alignAudioNamesWithTracks` reads the track
  languages from `source.hls` (`LANGUAGE`, else the `NAME` prefix) and, only on two or more
  conflicts with at least two tagged languages, rewrites that same array in place (Venom and its
  renewals keep the reference); a list built before the manifest arrived is rebuilt. Lengths must
  match. DASH `lang` values are positional (`ru0`…) and say nothing. Allplay (Alloha) serves one
  stream per dub, so a mislabelled dub there cannot be corrected.
- Provider embedding: the iframe itself is `no-referrer`, so the DOM never sees the extension
  URL, and `provider-embed-rules.json` restores the source site's Referer only for
  extension-initiated subframes marked `movieExtensionSite`. Without it providers substitute
  media and decoding fails while the timeline still moves, so verify real frames before and after
  seeking. `provider-ad-guard.js` (MAIN world) isolates ads without touching formats, playlists or
  time. `player-cleaner` adopts Venom's original video element and never copies another video's
  URL into it.
- `player-cleaner` observes only the active player subtree, owns only the nodes it marks and
  disposes its global listeners on reset. Its messages must match the active frame, origin and
  source request token.
