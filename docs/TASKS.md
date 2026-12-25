# Remaining work

What is still open after the first-load fixes and the removal of the old list pages.
Last reviewed on 2026-12-25. Delete an entry once it is done; `CHANGELOG.md`
records what was finished. Sections go from the most urgent to the least.

## Bugs users can see

- **«Смотреть» opened no player once.** In `npm run test:live:player` on 2026-11-07,
  Breaking Bad (404900) stayed on its details page after the press, with the button back
  to normal 40 seconds later, and the source steps failed because the player was closed.
  The next 5 presses on it and Interstellar opened the player. The test records no console
  and does not press twice, so the cause and whether a second press helps are unknown. It
  may be a press during a re-render, a watch run ending silently, or a regression from the
  film page's loading changes in 1.5.0.
- **The Kinopoisk API is used in version 1.4, its documentation describes 1.5.** No end date
  for 1.4 is known. A move touches `KINOPOISK_CONFIG.BASE_URL`,
  `KinopoiskService._fetchWithRotation` and `KINOPOISK_API_PREFIX` of the `kinopoiskProxy` function, needs
  a comparison of the answers with a working key and a deployment. The service also advises
  `eu-api.poiskkino.dev` for requests from abroad, and the proxy runs in us-central1.
- **A name only Firestore knows moves the navigation bar once.** It is described under "Known
  open defects" in [`tests/e2e/README.md`](../tests/e2e/README.md).
- **A prolific Kinopoisk person's later films get their year over several visits.**
  `/v1.4/person/{id}` lists the films without year or type. The person's own Kinopoisk
  page fills them in for its first 50 films at once; the rest come from the film pages
  read for posters, two at a time within the 10-second enrichment window, so a person
  with 250 credits (Matthew McConaughey, `kp:797`) shows some of them without a year,
  sorted last, until later visits have read their pages.
- **In a Venom frame, the first jumps of a search can load again.** Since 2026-11-28 Venom
  switches to HLS after three seeks within 5 s and back to DASH after calm watching
  (`switchEngineBySeeking`); on HLS, jumps forward and back stay inside the loaded part. What
  follows describes DASH, which still plays until the third seek and whenever the viewer just
  watches. The first switch in a session can take up to 7.5 s while Venom fetches its HLS module
  and first fragments; later ones about 1 s.
- **Earlier: in a Venom frame, a jump back, or forward presses 2–4 times a second, can load again.**
  What is left of the owner's report of 2026-11-27 (±10 s inside the loaded part looked as
  if loading started over). Venom (`player-venom@0.3.8`: Collaps, KinoGo, Ex-FS) plays
  through dash.js 3, which on every seek removes its whole buffer except the fragment being
  played and has no setting for that. `provider-buffer-keeper.js` keeps the data in the
  browser, so a jump plays at once, but dash.js still believes the data gone and downloads
  it again over what is there.

  Measured that day in the owner's Chrome with `node tests/live/player-seek.cjs <title>
  <source> --forward` (four +10 s presses that fit in the loaded part, every 5, 1, 0.5,
  0.25 and 0.1 s; Interstellar 258687, Breaking Bad 404900 for Seasonvar, 5401195 for
  AnimeGo):

  | Source | Player | Forward presses inside loaded data |
  | --- | --- | --- |
  | Rutube, AnimeGo | the extension's hls.js | all, 2–20 ms each; 300 s stay behind |
  | Seasonvar | the extension's page, a plain MP4 | all; one seek of 1.1 s at 0.1 s presses |
  | Collaps, KinoGo, Ex-FS | Venom frame, with the keeper | all at 5 s, 1 s and 0.1 s; at 0.25–0.5 s two of four in about one phase of three |
  | Alloha | its own frame player, with the keeper | all |
  | Veoveo | its own frame player, no extension scripts | all; it keeps about 90 s behind by itself |

  Before the keeper Venom kept one fragment after a seek: +10 s every second landed inside
  loaded data 5–7 times of 12, now 11–12. At 1080p Chrome's limit for one stream (about
  150 MB) holds roughly three minutes in all, so with Venom's two minutes ahead about one
  minute stays behind.

  Still open, all in Venom:
  - Presses 2–4 times a second sometimes land in a hole: dash.js was writing a fragment
    over kept data when the next seek aborted it, which leaves that fragment missing. A fix
    would have to skip appends of data the buffer already holds, which means reading
    fragment times out of the stream and telling a quality change apart.
  - A jump to a moment dash.js has no fragment for (any jump back past the played
    fragment) makes it flush everything across the playing moment and load again. Holding
    that flush back made the frame start over («Загрузка плеера…») in two runs of three, so
    the keeper lets it pass. The owner accepted jumps back as they are.
  - The extension's loader was never seen in a frame, even on 700 ms reloads; what a viewer
    sees there was not checked. Torrents were not run (same hls.js settings as Rutube).

  The script needs `npm run live:bridge`; `--detail` prints the seconds kept behind before
  each jump, the loaded ranges and what the player did to its buffer.
- **`PlaybackController.play`, `switchProvider` and the adapters' `mount` have no caller but tests.** The
  page opens every source by `changeVideoSource` since 2026-12-25. Remove them together with the tests
  that call them (`movieDetailsPhase3C/3E/3G`, `playbackControllerPhase3A`,
  `playbackSwitchPendingProgress`, `playerEpisodeProviderRuntimeAcceptanceAudit`,
  `broadcastEpisodePlayback`, `wave4SourcesAndPlayerReliability`), keeping what those tests say
  about `applySelection` and the progress.
- **A Live broadcast of a special (season 0) has no source that can play it.** VidSrc was
  the one adapter that declared `supportsBroadcastSelection` for S0; it was removed on
  2026-11-27, and Seasonvar refuses season 0. The admin's series editor therefore offers no specials;
  one already in the programme still opens and moves.
- **The language list in very short windows.** Below about 400px high, the upper option
  can sit under the header when the page is scrolled to the end; scrolling up reveals
  it. This comes from the geometry, and no test covers it.

## Achievements

Asked for by the owner. The catalog is `src/shared/achievements/AchievementCatalog.js`;
`AchievementEngine.js` computes every metric from data `AchievementService.js` already
reads (ratings, shared movie documents, reactions, marathon items, lists, game results).
A reached tier is stored in the user's document and merged, so changing thresholds never
takes a tier away. Names and conditions live under `achievements.items.<id>` in
`src/shared/i18n/locales.js` (a yearly series under its series name, with `{year}`);
`tests/achievementEngine.test.mjs` covers the engine. «Десятка» at 50, the marathon win,
the mini-game achievements and the yearly «Итоги года», «Хэллоуин» and «Кино под ёлкой»
are done.

1. **Ideas for the features added since November.** Proposed on 2026-12-08 for the owner
   to pick from. Those marked *new counter* need the action recorded in Firestore, because
   the engine sees nothing else; the rest can be computed from what it already reads.
   - «Не вставая с дивана»: rate N films from the player's credits prompt. *New counter*,
     or a `source` field on the rating.
   - «Без заставки»: skip N openings, recaps or credits with the player's skip button.
     *New counter.*
   - «В компании»: finish N films in a watch room («Вместе») with someone else there.
     *New counter.*
   - «В эфире»: watch N Live shows, or a hidden one-off for being there when a premiere
     starts. *New counter.*
   - «Сезон за выходные»: rate every episode of a season within three days. From episode
     ratings, if they carry the episode count of the season.
   - «Перфекционист»: rate every episode of a series. Same data as the one above.
   - «В день премьеры»: rate an episode on its release day (the calendar's air date).
     Needs the air date next to the rating.
   - «Кассовый хит»: rate a film while it is in the «Прокат» weekend top 10. Needs the
     chart at the moment of rating.
   - «Запасливый»: download N films for later through Downloads. *New counter*: downloads
     live in MediaPlayer Suite, not in Firestore.
   - «Колесо фортуны»: spin the Random wheel N times. *New counter.*
   - «Читатель»: read N full articles on the News page. *New counter.*

## Planned features

In the owner's order (2026-11-26). Each needs a mock-up and the owner's go-ahead before
it is built. Achievements are in their own section above.

1. **Picking a film by swiping, for the company.** Everyone in a room sees the same posters
   and swipes yes or no; a film everyone liked shows as a match. Candidates can come from
   the Random pool or the members' watchlists. Watch rooms already keep shared room state.
2. **Reactions on the timeline.** In a watch room or on Live, reactions are tied to the
   moment of the film; a later viewing shows above the seek bar where the company laughed
   or jumped. Needs a decision on where reactions are stored and how long.
3. **Box office page: what is left.** The page is built (2026-11-28): `src/pages/box-office/`,
   a «Прокат» section in the top bar, data from `BoxOfficeService` (The Numbers chart pages).
   Not done from the approved mock-up (`docs/mockups/box-office.html`):
   - hiding the Home «Сейчас в кино» row: Home has no section settings yet;
   - the Russia market: The Numbers has none, and a Kinopoisk source was not looked at;
   - budgets and a weekly trend per film in the weekend chart: the chart page has neither,
     and reading every film's own page costs a request per film;
   - TMDB matches for films whose TMDB original title differs from The Numbers' English one
     («Godzilla Minus Zero», «Ramayana»): they show without poster or link rather than risk
     a wrong one.
   The navigation the owner chose (2026-11-28) is «Микс» in `docs/mockups/navbar.html`.

## Film page speed

A real browser's first open from Home took 1289 and 1532 ms before the cache and
Firestore fixes: about 355 ms to start the page, 340 ms for the session, 220–270 ms for
Firestore and 370–545 ms for TMDB. `MovieDetailsPerf` prints this: see
[`movie-details-performance-tracing.md`](movie-details-performance-tracing.md). The fixes
have been measured only in the rig so far.

- **Waiting for the session.** The page asks for nothing until the session is confirmed.
  `tmdbProxy` takes no token and `movies` is publicly readable, so loading could start
  sooner, but the rule that no provider work starts before auth is deliberate and a test
  enforces it. A guest would spend a TMDB request. This needs a decision.
- **Separate scripts in the unpacked extension.** `dist/` bundles the film page since
  2026-12-04 (ready in 301 ms instead of 446 ms in the rig), but the extension loaded
  from the repository root, the copy the owner's Chrome runs, still loads every file
  separately, so measurements there show the old timing.
- **Loading on hover.** Now possible, since it can use the same cache, but it spends a
  `tmdbProxy` request per hover. Worth deciding after a real-browser measurement.

## Sources worth a look

- **A series on KinoGo through the balancer's own frame.** `KinogoAdapter` counts only
  `stravers.live`, `allarknow.online` and `stloadi.live` as able to change episodes, and the
  series tried (Breaking Bad, The Simpsons) all came through `stravers.live`, where
  «Следующая» works. A series with only the balancer's frame has not been seen: it would
  say it cannot open the episode, though Ex-FS changes episodes on that same player.
- **Rutube plays one video per series.** Its search takes the title only, so on Breaking Bad
  S1E2 it played the 58-minute S1E1; the hint now says the video was found by title. A search
  that names the season and episode was not built.
- **The start picture of Seasonvar** is 722×406: the one stream it serves.

## Rig reliability

- **`npm run test:live:player` waits three minutes on a closed port.** It could test the port
  first and report at once that the switch is off, instead of saying Chrome did not allow the
  connection. Until then, `tests/e2e/README.md` gives the check to run by hand.
- **`tests/sourceRefreshCoordinator.test.cjs` failed once in `npm test`** at line 45, with
  `cooldown` instead of `refreshed`, and stopped the rest of the chain. It then passed 6 of
  6 runs alone and every later full run. The cause has not been looked into.
- **A 23px snap when the rating dialog opens** was seen once and not reproduced. It
  matches the arithmetic of the `scale(0.9)` entry, but that is unproven, and it could
  rarely fail `home-to-rating.spec.cjs` under load.
- **Emulators left running.** After a headed run a Firestore emulator stayed alive and
  held port 8180, which can stop the next run from starting. The cause is unknown.
- **`spawn UNKNOWN` when launching Chrome** happened once in a Settings test and not in
  the three runs after it. The cause is unknown.
- **The signed-in Home has no strict check on Films.** The 1px limit in
  `nav-first-load.spec.cjs` applies to guests only.
- **`tests/` is not linted.** `npm run lint` covers `src` and `content-scripts`. ESLint
  run directly reports one old `no-empty-pattern` on `({}, use)` in
  `tests/e2e/lib/fixtures.cjs`.

## Not checked outside the rig

The rig runs Chromium against Firebase emulators, so these have not been seen working:

- Signing in through the real toolbar popup (the rig opens `popup.html` in a tab),
  Google sign-in, and real Firebase network delays.
- The rating dialog opening at once in a visible window and on a real network. The hint
  for a slow read has been asserted by a test but not looked at on screen.
- Button widths on Settings when the real font loads: the rig blocks Google Fonts.
- The first Settings load after an extension update, when the saved language differs
  from the browser's.
- Whether an old Favorites, Watchlist or Watching link flashes an empty page before it
  reaches Bookmarks.

## Possible cleanup

Each of these needs a decision first.

- **`search.css`** is still loaded by Ratings (and Search itself) for rating-modal
  compatibility; Collection no longer loads it. See the search compatibility boundary in
  [`.agents/rules/visual-design.md`](../.agents/rules/visual-design.md).
- **The old `watchlist` collection.** Films saved by the removed buttons on external
  sites stay there and do not appear in Bookmarks; nobody has counted them. Moving or
  deleting them is a write to the production database. The extension no longer reads that
  collection or the old `watching` one.
- **`web_accessible_resources`** still exposes `libs/*.js`, `src/shared/firestore.js`,
  the shared services and several pages to every site through `<all_urls>`. The removed
  site scripts loaded those files into host pages. What is left may need far less, but
  `player-cleaner.js` and the provider frames must be checked before narrowing it.
