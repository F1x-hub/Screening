<div align="center">

# Сеанс

**Screening** in the English interface. A Chrome extension for a circle of friends
who discover, rate and watch movies, series, cartoons and anime together: shared
ratings and reviews, a live channel, movie marathons and a built-in player.

Chrome shows the name from `_locales` by its own interface language; pages inside
the extension follow the language chosen in its settings.

<p>
  <img src="https://img.shields.io/badge/MANIFEST-V3-1687c9?style=flat-square&logo=googlechrome&logoColor=white" alt="Manifest V3">
  <img src="https://img.shields.io/badge/VERSION-1.8.2-69b500?style=flat-square" alt="Version 1.8.2">
  <img src="https://img.shields.io/badge/JAVASCRIPT-ES6%2B-f0d000?style=flat-square&logo=javascript&logoColor=111827" alt="JavaScript ES6+">
  <img src="https://img.shields.io/badge/VANILLA-ES6%2B-e2c400?style=flat-square" alt="Vanilla ES6+">
  <img src="https://img.shields.io/badge/AUTHOR-FIX-f47721?style=flat-square" alt="Author Fix">
  <img src="https://img.shields.io/badge/LICENSE-MIT-9299a1?style=flat-square" alt="MIT License">
</p>

The extension combines Kinopoisk and TMDB metadata, community ratings, personal
lists, provider-aware playback, and Firebase synchronization in one interface.

</div>

## Highlights

- Discover films and series through search, catalogue pages, recommendations, and
  random picks.
- Rate titles from 1 to 10, write reviews, edit personal ratings, and browse the
  community feed.
- Manage Rated, Watching, Watchlist, Favorites, bookmarks, and custom collections.
- Open rich movie and person pages with credits, seasons, episodes, trailers,
  collections, ratings, related titles, and awards and nominations from every
  ceremony Kinopoisk lists; a studio in a film's credits opens its own page with
  the films and series it made.
- Resume series playback, track watched episodes, switch providers, and select a
  season or episode without losing the active playback context.
- Use the optional local MediaPlayer torrent source picker for films and series without exposing
  Jackett credentials or torrent locators to the extension.
- See every downloaded torrent on the **Downloads** page (header icon, shown once MediaPlayer is
  connected): filter, search, pause, resume, delete one or several copies, and open a copy in the
  film's player.
- Use HLS and direct-video playback, opening and credits skip for series and anime
  (from public databases, and found in the picture itself when those do not fit the
  release), and the built-in anime radio.
- Take a break with the mini-games, among them Battleship on 3D boards: against
  the computer at three levels, with no account, or against other extension users
  in an open game, by a code for a friend or by a challenge by name, with every
  online shot refereed on the server.
- Play chess on a real 3D board: against a bot with six levels, or online against
  other extension users with clocks, draw offers, rematches and ratings.
- Play Salvo («Залп»), turn-based artillery on destructible islands in WebGL, full
  screen: solo, where you lead one fighter of a team and bots play the rest, or
  online against other extension users, one fighter each, in two equal teams or
  everyone for themselves, with every turn streamed to the other players.
- Preview frames and their timestamps while hovering over the custom player's
  timeline when a direct video or HLS preview source is available.
  This includes native Rutube and torrent streams and supported Ex-FS/KinoGo
  provider frames. Rutube's embedded player is supported when its
  active HLS source is exposed; opaque, DRM, and DASH-only sources without an
  HLS/file alternative cannot supply frames to the independent preview decoder.
- Watch with an ambient light: the colours of the picture spread behind the player on
  every source («Подсветка» in the player menu). Sources whose picture the page cannot
  read use a tab capture, which needs Chrome's optional access to all sites.
- Follow the box office on the **Прокат** page (a section of the top bar): the current US and
  Canada weekend chart, all-time worldwide and domestic records, genre shares and the top
  films of each year, read from The Numbers and linked to the films' pages; Home lists the
  weekend's top six, and a film page shows the film's place in the chart or the records.
- See on a world map where the films and series you rated come from («Страны» in the
  profile's «Статистика»), and open any country's films the way a genre opens them.
- Meet Popcorn, the pixel mascot who lives in the top bar: he breathes, blinks and plays
  small idle acts, walks along the bar, can be picked up, shaken and thrown, flies home
  on rockets, and reacts to a saved score, a film added to a list, a playing film, page
  loads, errors and empty lists, and stays the same from page to page. A switch in
  Settings turns him off in every open tab at once.
- Use light/dark themes with optional seasonal decor, Popup or Side Panel mode,
  localized UI, and accessible controls.
- Give administrators tools for user approval, moderation, mappings, and service
  diagnostics.

## Stack

| Layer | Technology |
| --- | --- |
| Extension | Chrome Manifest V3 |
| Client | Vanilla JavaScript, HTML, CSS |
| Backend | Firebase Authentication, Firestore, Storage, Cloud Functions |
| Providers | Kinopoisk, TMDB, IMDb, YouTube, The Numbers, AniSkip, AniLiberty, TheIntroDB, IntroDB, Spotify, MediaPlayer |
| Playback | HLS.js, HTML5 video, provider-specific adapters |
| Build | npm, copyfiles, Terser, Rimraf, Nodemon |
| Quality | ESLint, Node.js regression tests, JSDOM, Playwright |

## Architecture

```text
Popup / pages / side panel
        │ typed runtime messages and shared services
        ▼
Background service worker ── Offscreen documents ── Content scripts
        │
        ├── Provider adapters: Kinopoisk, TMDB, IMDb, streaming providers
        ├── Local cache: chrome.storage.local
        └── Cloud data: Firebase Auth, Firestore, Storage
```

The extension keeps provider concerns behind shared services. Movie identity is
resolved before enrichment, with Kinopoisk IDs retained as the legacy-compatible
root identifier. Local caches reduce repeated provider requests, while Firestore
stores account data, ratings, aggregates, and synchronized collections.

Playback is isolated behind parser and provider capability contracts. The player
controller owns selection, lifecycle, progress, and episode state so provider
switches do not silently overwrite the user's explicit season or episode choice.
The optional MediaPlayer torrent flow is a separate local capability: Native
Messaging pairs the extension, while the extension handles only opaque source IDs,
file IDs and short-lived playback sessions. Current Suite builds support movies
and episode-aware TV torrents. A unique matching episode opens directly; ambiguous
or unrecognized files require an explicit choice. Saved files retain their episode
identity, and native playback uses the canonical progress controller.

The shared player settings list actual audio streams and supported text subtitles.
Subtitle extraction requires a completed file; bitmap subtitles remain unsupported.
Audio changes prepare a replacement while retaining the previous session, with a
bounded wait and the same position and paused state. Progressive HLS still limits
seeking to prepared media; this is not full TorrServer/Lampa parity.

## Repository layout

```text
.
├── CONTEXT.md              # Canonical product and visual terminology
├── src/
│   ├── background/       # Service worker and declarative network rules
│   ├── offscreen/        # Browser-context scraping and audio documents
│   ├── pages/            # Home, search, catalogue, details, profile, admin, etc.
│   ├── popup/            # Popup and Side Panel entry point
│   └── shared/           # Services, components, config, errors, i18n, styles
├── content-scripts/      # Scraper, session bridge, and player integrations
├── functions/            # Firebase Cloud Functions
├── rules/                # Firestore and Storage security rules
├── scripts/              # Build, minification, backfill, and puzzle generators
├── tests/                # Unit, contract, integration, and regression tests
├── libs/                 # Bundled third-party browser libraries
├── docs/                 # Focused architecture and operational notes
├── manifest.json         # Source Manifest V3 configuration
└── dist/                 # Generated extension bundle; never edit directly
```

## Requirements

- Node.js and npm.
- A Chromium browser with Manifest V3, Side Panel, and Offscreen Document support.
- Provider credentials configured for the services enabled in your environment.
- A Firebase project when authentication, ratings, profiles, or synchronization are
  used.

## End-user installation on Windows

The released extension is installed and serviced by Extension Hub
(`ExtensionHubSetup.exe`), the only file a user downloads. The hub is a separate
program ([F1x-hub/ExtensionHub](https://github.com/F1x-hub/ExtensionHub)) shared with
other extensions. It installs the extension once, registers automatic updates and can
install the optional MediaPlayer Suite. After that it has no window or startup entry:
the extension starts it in the background only when it needs to update something.

### First installation

1. Download [`ExtensionHubSetup.exe`](https://github.com/F1x-hub/ExtensionHub/releases/latest/download/ExtensionHubSetup.exe)
   from the [latest hub release](https://github.com/F1x-hub/ExtensionHub/releases/latest) and run it.
2. In the MovieList block click **Установить**. The hub downloads the latest signed
   extension, checks its signature, size and SHA-256 hash, installs it (by default into
   `%LOCALAPPDATA%\MovieList\Extension`) and registers automatic updates.
   **Подключить эту папку…** connects an existing unpacked folder instead.
3. Chrome does not let programs add unpacked extensions, so one manual step remains:
   click **Открыть chrome://extensions**, enable **Developer mode**, choose
   **Load unpacked** and paste the folder path (**Скопировать путь** copies it).
4. If the browser was open while the hub registered the host, completely restart the
   browser and open the extension once.

The hub needs the Microsoft Edge WebView2 runtime (part of Windows 11); without it
the plain connection form opens instead. It registers the Native Messaging host for
the current Windows user and adds **Extension Hub** to the Start menu, so it can be
reopened later, for example to install MediaPlayer. The hub updates itself; running
a newer `ExtensionHubSetup.exe` once also upgrades the installed hub.

Every MovieList release still carries `MovieListSetup.exe`. It is the same program
under its former name, kept so that already installed hubs and extension versions
find it; new installations should use the link above.

### How updates work

Every few hours the extension asks Extension Hub about a new release. The hub
downloads the ZIP, verifies its signature, size and SHA-256 hash, replaces the loaded
extension folder, and the extension reloads and confirms the new version. While the
extension's radio or a video plays, or an extension page does not answer, an automatic
update waits; a manual update asks whether playback should be interrupted. Before the
folder is replaced, the extension's own pages are closed. MovieList 1.8.0 and newer need
Extension Hub 2.1.0; an older hub updates itself first.

To start a manual check, open **Settings → Updates** and click **Проверить и установить
последнюю версию**. You do not need to download a new ZIP or run Setup for each release.
Only the release archive updates itself; a development or locally built copy only shows
what the hub reports.

### If an update fails

1. Leave the extension folder in place and wait a moment before retrying.
2. Check that the browser can open GitHub and `release-assets.githubusercontent.com`.
3. Click **Проверить и установить последнюю версию** again.
4. If the settings page reports a connection or update error, click
   **Скачать журнал обновлений** and send the downloaded JSON file with the problem
   description.
5. If the message asks for Setup or reports that Chrome loads another folder, run
   the latest `ExtensionHubSetup.exe`, use **Сменить папку…** to select the folder
   loaded in the browser, and restart the browser.

Do not select the ZIP file itself, the repository source archive, or a parent folder
that does not contain `manifest.json`. Only one hub window can be open at a time.

## Local setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Configure provider credentials. Start from
   `src/shared/config/tmdb.config.example.js` and create the local
   `src/shared/config/tmdb.config.js` with your TMDB Read Access Token(s).

3. Configure the Kinopoisk proxy secret in Firebase Secret Manager. Store a JSON
   array of keys; the command prompts for the value and never writes it to the
   extension source:

   ```bash
   firebase functions:secrets:set KINOPOISK_API_KEYS --project movielistdb-13208
   ```

   Deploy the proxy before installing the updated extension. The proxy requires
   a Firebase ID token and returns `AUTH_REQUIRED`, `KP_QUOTA_EXHAUSTED`, or
   `KP_UPSTREAM_UNAVAILABLE` without exposing provider credentials. After the
   new flow is verified, revoke any previously exposed Kinopoisk keys.

4. Configure Firebase for the target project and deploy the rules/functions that
   belong to that environment. Keep credentials and service-account files out of
   version control.

5. Build the extension:

   ```bash
   npm run build
   ```

6. Open `chrome://extensions`, enable Developer mode, choose **Load unpacked**,
   and select the generated `dist/` directory.

## Jackett indexer selection

1. Install MediaPlayer Suite: **Установить плеер** in Extension Hub, or
   **Settings → Updates → Компоненты Windows → Установить**. The hub downloads the
   signed `MediaPlayerSuiteSetup.exe` from the component catalog and starts its
   wizard, which asks for Windows administrator permission once.
2. Reload the extension, open Settings, and enable MediaPlayer. The registered Suite
   is detected and checked automatically; use **Выбрать папку** for an older or
   custom installation, then **Подключить MediaPlayer** to retry.
3. Open **Индексеры Jackett** and use **Добавить индексер** to search the available Jackett catalog.
   Select a source to add it through the MediaPlayer server, then open **Настроить** if it needs
   tracker credentials.
4. Toggle sources to choose which indexers participate in new searches. Changes save immediately;
   at least one configured indexer must remain enabled.

Turning a source off does not delete its Jackett settings or credentials. Setup preserves existing indexer files and
uses a provisioning marker to avoid restoring defaults deleted after provisioning. The current
installer ships only RuTor and NoNaMe Club; 1337x, EZTV, TorrentGalaxyClone, and YTS from older
installations remain visible until removed in Jackett.

**Проверить** confirms that Jackett responds and still lists the configured indexer. It does not
perform a tracker search or validate tracker credentials. If the list cannot load, check the
local MediaPlayer and Jackett services; an older Suite version requires the current installer.

In **Settings → MediaPlayer → Папка для фильмов и сериалов**, choose a folder,
review the new path and save it. New torrent stores use that destination; existing
downloads retain their original paths. The local service persists the choice across
restarts and upgrades. If Windows denies write access, the explicit access button
can grant LocalService access to a safe folder owned by the current user. Missing
disks and invalid paths are reported without silently changing the destination.

**Settings → Updates → Extension Hub и MediaPlayer** shows the hub and the installed
MediaPlayer versions with their actions. MediaPlayer has its own automatic-update switch
(on by default); the hub updates itself while automatic updates are on. The extension
decides when to update; the hub applies the update. Automatic Suite
updates run only through its protected maintenance service and never raise a
Windows prompt. An installation without a version marker or maintenance service
(for example one below a user-owned folder such as `D:\programs`) shows
**Восстановить установку**, which runs the full Suite Setup and keeps films,
settings and pairing. See the
[release procedure](docs/UPDATER_RELEASE.md#component-updates) before publishing.

## Development commands

| Command | Purpose |
| --- | --- |
| `npm run build` | Clean, copy, bundle the deferred scripts of Home, the film page and eleven more pages (`scripts/bundle-pages.js`), and minify the production build into `dist/` |
| `npm run dev` | Build once and rebuild when source files change |
| `npm run lint` | Run ESLint for source and content-script JavaScript |
| `npm test` | Run the complete regression suite |
| `npm run test:random-wheel` | Verify wheel sound timing, looping, fades, saved volume, seasonal tracks, cancellation, the single-film marathon pick, and random-page regressions |
| `npm run test:rating-uniqueness` | Verify the one-rating-per-user-and-movie contract |
| `npm run test:rating-integrity` | Verify rating ingress and legacy-record deduplication |
| `npm run test-word-guess` | Run WordGuess data, controller, and persistence tests |
| `npm run test-games-modal` | Run mini-games launcher and «Мини-игры» page, Rubik's Cube, games regression and movie quiz tests |
| `npm run test:battleship` | Verify the Battleship rules, the `battleship` Cloud Function on an in-memory Firestore, fleet placement, the client, the cross-page notices, the 3D board's geometry and flat fallback, and the computer's three levels with its saved local game; the two-browser game and a guest's game against the computer are `npm run test:e2e -- battleship` |
| `npm run test:chess` | Verify the chess rules (perft, SAN, draws), the bot, the `chess` Cloud Function on an in-memory Firestore, the local store, clocks, notices and strings; the two-browser game is `npm run test:e2e -- chess` |
| `npm run test:zalp` | Verify Salvo («Залп»): both locales cover every string of the page and the engine, the page keeps to the extension CSP, terrain, blast and projectile rules, the computer's aim and the menu link; a recorded turn replays identically on a second game and a game rebuilt from seed, craters and snapshot matches the live one; the `zalp` Cloud Function's rooms, teams, turn stream, turn order, skipped turns and the end on an in-memory Firestore. The two-browser game is `npm run test:e2e -- zalp` |
| `npm run vendor:three` | Rebuild `libs/three.games.min.js`, the three.js subset shared by the Rubik's Cube, chess and Battleship (after upgrading `three` or importing new names from it) |
| `npm run map:world` | Regenerate `src/shared/data/worldMap.js`, the profile's world map, from the `world-atlas` Natural Earth outlines (after changing `scripts/build-world-map.mjs` or upgrading `world-atlas`) |
| `npm run test:visual-design` | Verify the monochrome palette and shared UI token contract |
| `npm run test:seasonal-theme` | Check seasonal decor dates and that seasonal achievements keep them, opt-out, Settings preview and the Home season banner |
| `npm run test:new-year-browser` | Run the built extension with a pinned clock through the New Year season: sign, gifts, countdown, snow and reduced motion |
| `npm run test:popup` | Verify popup interactions, request races, failure recovery, profile caches and shared surface contracts |
| `npm run test:media-player` | Verify the local MediaPlayer client and torrent picker contract |
| `npm run test:component-updates` | Verify the signed component catalog, the Suite release and the Settings Updates pane in Chromium, with the real Extension Hub client in an unpacked extension |
| `npm run test:hub-updates` | Verify `HubUpdates.js` (busy reasons, page closing, the media player port, the migration from 1.7.0), the update texts of every state in both languages and the Extension Hub prompt |
| `npm run test:player-smoke` | Load the unpacked extension in Chromium and verify synthetic HLS frames with local fixtures and blocked external probes |
| `npm run test:player-menu-smoke` | Check escaped provider labels in the real cleaner menu at desktop/narrow widths in both themes |
| `npm run test:player-network-experiment` | Reproduce redirect, DNR allow and iframe-initiator boundaries on test-owned local servers; does not enable production URL policy |
| `npm run test:player-hls-policy` | Verify controlled HLS frames and zero server hits for rejected initial URLs, redirects, child resources and keys on test-owned servers |
| `npm run test:watch-room` | Verify watch-room sync, sessions, invites, RTDB rules, and the room Cloud Function and cleanup |
| `npm run test:e2e` | Build, then click through the real extension in Chromium against local Firebase emulators and check motion and screenshots; see [`tests/e2e/README.md`](tests/e2e/README.md) |
| `npm run test:e2e:headed` | The same journeys in a visible browser, for frame timing on a real GPU (skips screenshot comparison) |
| `npm run test:e2e:update` | Rewrite the screenshot baselines after an intended visual change |
| `npm run package` | Build and create `movie-rating-extension.zip` |
| `npm run test:security` | Verify the Firestore/Storage access-rule contracts, absence of embedded credentials, and the `spotifyToken` handler |
| `npm run backfill` | Run the administrative Firestore backfill utility (needs `BACKFILL_RUNNER_EMAIL` and `BACKFILL_RUNNER_PASSWORD`) |

After a rebuild, reload the unpacked extension from `chrome://extensions`. Source
files live under `src/`; `dist/` is generated output and must not be edited by hand.

The player smoke test uses the Chromium already installed for Playwright; set
`PW_CHROMIUM_PATH` only to a compatible existing full Chromium executable.
Its fixture server binds to `127.0.0.1:3000` and refuses to replace an existing
listener. For the T0 harness, use a free loopback port if the real MediaPlayer
already occupies that port (PowerShell: `$env:PLAYER_FIXTURE_PORT='0'; npm run test:player-smoke`).
This verifies the offline harness; the separate `test:player-hls-policy` checks the
implemented controlled-HLS boundary. Neither test verifies live providers.

## HDRezka film source

HDRezka searches the film's title and year from the normal source rail. Only
matching films are offered; series and premium streams are not supported yet.
The player requests fresh links on each start and dubbing change, with one
bounded refresh if a link expires. Quality uses the shared player menu;
quality and dubbing changes preserve position and pause. HDRezka dubbing is
selected under **Settings → Voiceover** in the player, without a toolbar selector.
Premium-labelled translations (including `b-prem_translator`) are excluded
before choosing the default; duplicate mobile/desktop entries are merged.
Errors distinguish a browser challenge from unavailable or Premium-only streams.
Playback failures log `[HDRezka] Playback failed` with a closed stage/code
record, a closed CDN/HLS reason and an HTTP error status when available,
without stream URLs or tokens. CDN diagnostics distinguish a network failure,
timeout, HTTP error, rejected final URL and a response without an HLS playlist;
unexpected bodies are classified as HTML, JSON, empty or other without logging them.

Search and stream discovery reuse an already-open HDRezka tab with its normal
session, without navigating or closing it. When no site tab is open, requests
first run from the extension with browser-managed cookies. If that context is
rejected, discovery uses a shared hidden HDRezka frame in the existing offscreen
document. Its isolated content bridge validates the extension sender, frame,
origin and per-context nonce. The frame cannot open popups or navigate the film
page. A narrow rule removes only the homepage's X-Frame-Options for subframes
initiated by this extension; other pages, CSP and CDN policies are unchanged.

If hidden discovery cannot acquire access, one temporary inactive site tab
obtains the requested data and retries the hidden context. Concurrent requests
share the temporary tab without switching focus. It closes after 1.5 seconds
with no discovery requests in flight; quality changes use the acquired stream
variants and do not reopen it. Session storage retains only its tab ID so an
interrupted cleanup can recover after a service-worker restart. User-opened tabs,
and temporary tabs that the user focuses or navigates, are preserved.
If the site still requires a browser check, use **Открыть HDRezka** to focus
the existing session, complete the check, then return and press
**Повторить поиск HDRezka**. Retry validates both search and film details; if
HDRezka is still the selected source, it resumes the pending playback. A different
active provider keeps playing. The extension does not solve challenges or export
cookies. Rebuild and reload the extension before testing from a film card
(for example, «Человек-паук», 2002).

Signed links stay in memory. Preferences store only quality and dubbing IDs.
The routing host `stream.voidboost.one` resolves in a hidden bundled iframe
inside the existing extension page. Its own Content Security Policy checks
every connection and redirect, allowing only that host and the servers directly under it,
such as `weyland.stream.voidboost.one`. The CDN keeps adding servers, so they are not named.
Different quality variants can route to different hosts; the default 480p path
is checked separately from higher-quality playback. CDN resolution and quality
changes do not create browser tabs; the resolver frame is removed on success,
failure, timeout or disposal.
Playback omits cookies, rejects further redirects, and restricts HLS requests
to the resolved manifest's origin and directory. Other provider policies keep
their existing allowlists.

Run `npm run test:hdrezka-provider` for synthetic search/session, matching,
quality/dubbing, challenge, redirect-boundary and cleanup checks. These tests
do not establish that a user's installed browser session passes the live site.

### Manual playback pilot

Open `src/pages/hdrezka-probe/hdrezka-probe.html` under the loaded extension's
`chrome-extension://<extension-id>/` origin after rebuilding and reloading it.
Import a local Network HAR and press **Воспроизвести** to test a captured stream
in the shared HLS player. **Остановить** disposes playback; **Очистить** also
forgets the imported sources. The HAR is not uploaded and signed URLs are kept
only in page memory. Captures may expire and need to be recorded again.

The separate pilot tests a captured stream. It does not search HDRezka, select
dubbing, or refresh signed links. Only successful `.m3u8` responses on the seven
final hosts listed above are accepted; routing URLs must resolve first.
Its separate `hdrezka` transport profile omits cookies, rejects redirects, and
restricts child requests to the captured manifest's origin and directory. The
existing remote-provider profile retains its previous host allowlist.

Run `npm run test:hdrezka-probe` for offline import, playback, seeking, error and
layout checks. An explicit live check uses
`$env:HDREZKA_PROBE_HAR='<absolute HAR path>'; node tests/hdrezkaProbeBrowser.cjs`
in PowerShell; it loads only the pilot/player files into an empty Chromium
profile and contacts the captured CDN. Reports contain aggregate results, not
signed URLs, and are written under `artifacts/hdrezka-probe/`.
Set `$env:HDREZKA_PROBE_DIST='1'` as well to check the generated `dist/` files.

## Data and security notes

- Authentication and account-scoped data are handled through Firebase.
- Ratings, watchlists, favorites, collections, and movie aggregates are protected
  by Firestore rules and the approved-user lifecycle.
- Provider responses and playback state may be cached in `chrome.storage.local`.
- Extension-owned HLS uses a non-progressive Fetch loader. Remote manifests must
  use HTTPS on the reviewed Kodik/Rutube host families; child resources must use
  public HTTPS addresses. The torrent profile permits only `http://127.0.0.1:3000`
  resources within the captured session manifest's directory; a matching active
  session and request generation are required before selecting that profile.
  Redirects are rejected before following them, including redirects within an
  allowed host. A source needing redirects, cookies, DRM or an unknown manifest
  host falls back or reports an error until separately supported and verified.
  DNS rebinding/private DNS resolution, direct MP4 and provider-owned iframe
  requests remain outside this controlled-HLS guarantee. No provider sandbox is
  enabled by default, and no backend authorization or global DNR isolation is implied.
- Content scripts run only on the domains declared in `manifest.json` and exchange
  data with the extension through runtime messaging.
- Do not commit `tmdb.config.js`, service-account keys, API tokens, or other local
  credentials.

## Operational notes

- Provider availability and HTML layouts can change without notice; provider
  adapters include fallbacks, caching, and bounded retry behavior where possible.
- Kinopoisk and other provider quotas are guarded by rotation and circuit-breaker
  logic. Kinopoisk API keys belong only to Firebase Secret Manager; client API
  requests must use the authenticated `kinopoiskProxy` and avoid unbounded calls.
- The Numbers integration is an opt-in, low-volume HTML adapter and is not a
  substitute for a licensed data feed.
- Generated files in `dist/` should always be refreshed through the npm build
  scripts.

## Documentation map

- [`docs/aegis/plans/2026-10-15-pro-player-and-sources.md`](docs/aegis/plans/2026-10-15-pro-player-and-sources.md)
  — audited source/player roadmap and its linked execution plan; see the [implementation status](docs/aegis/work/2026-10-15-pro-player-and-sources/90-current-status.md) for completed work and remaining gates.
- [`CONTEXT.md`](CONTEXT.md) — canonical project and visual terminology.
- [`docs/PARSERS.md`](docs/PARSERS.md) — parser and provider integration notes.
- [`docs/dynamic-parser-architecture.md`](docs/dynamic-parser-architecture.md) —
  parser architecture plan and boundaries.
- [`docs/movie-details-performance-tracing.md`](docs/movie-details-performance-tracing.md)
  — MovieDetails performance tracing.
- [`docs/design-system.md`](docs/design-system.md) — visual language, neutral palette,
  CSS ownership, allowed color exceptions, and UI review checklist.
- [`docs/UPDATER_RELEASE.md`](docs/UPDATER_RELEASE.md) — signed GitHub release and
  one-time Windows updater setup.
- [`tests/e2e/README.md`](tests/e2e/README.md) — browser test rig, including the player
  on real sources (`npm run test:e2e:player`): how to run it, read
  its filmstrips, add a journey, and which defects it currently lists as open.
- [`docs/TASKS.md`](docs/TASKS.md) — open work: checks to run first,
  known bugs, rig reliability, and possible cleanup.
- [`docs/README.md`](docs/README.md) — extended user-facing feature guide.

## License

MIT

## Changelog

The release history, with pending work in its Unreleased block, is in
[`CHANGELOG.md`](CHANGELOG.md). The extension manifest is the source of truth for the Chrome
build version; `package.json` keeps npm-compatible three-component semver metadata.
