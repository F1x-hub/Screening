# Updater and Extension Hub (Windows and macOS)

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- **One version rule.** The update hub and the client for extensions live only in
  `F1x-hub/ExtensionHub`. Binder and MovieList hold identical `hub/hub.lock.json` and
  `hub/hub.lock.json.sig`, byte for byte the files of the latest hub release, and the client
  files with the hashes from the lock. They change only through `npm run hub:sync`, never by
  hand. CI does not build an extension release with a stale lock. Extension repositories hold
  no hub sources. When a new hub is released, both extensions are synchronized the same day.
- `hub/` holds the pinned hub key `hub-public.pem` (never written by `hub:sync`), the lock, its
  signature and the client (`hub-client.js`, an IIFE with the global `ExtensionHubClient`, and
  `hub-client.d.ts`). `npm run copy-hub` copies the client to `dist/hub/`, and the worker, the
  settings page and the popup load it as a classic script. `npm run hub:check` (`scripts/hub/`) verifies
  the signature and the hashes, fails on a `.cs`, a `.csproj` or a copy of the client outside
  `hub/`, and compares the lock with the latest hub release; it runs on every push and pull
  request and first in the release workflow. `npm run test:hub` covers these scripts.
- `com.movielist.updater` is served by Extension Hub. For MovieList it validates signed metadata,
  stages ZIPs, replaces the unpacked directory through one recovery directory and confirms
  activation before cleanup. It never accepts shell commands or arbitrary paths from the
  extension, and a hub never replaces itself with an older one. Since 1.8.0 the extension speaks
  protocol v2 through the shared client; the hub still answers v1 for MovieList 1.7.0 and older
  (`contracts/movielist-v1` in the hub repository). The signed lock is the only updater version
  source in this repository. The extension entry of `update.json` and `components.json` needs
  hub 2.1.0 (`MIN_UPDATER_VERSION`, `EXTENSION_MIN_UPDATER_VERSION`); the `updater` and
  `mediaPlayerSuite` entries keep 1.1.4 (`COMPONENT_MIN_UPDATER_VERSION`), so an older hub first
  takes hub 2.1.0 through the `updater` entry and only then the extension. Never raise the
  `updater` floor: a hub below it could not update itself any more.
- A release takes the hub instead of building it: `scripts/package-release.js` runs
  `scripts/hub/setup.mjs`, which downloads `ExtensionHubSetup.exe` of the locked version,
  checks it against the lock and the signed `hub.json` of that hub release, runs
  `--component-probe` and writes the same bytes as `MovieListSetup.exe`. That asset name and the
  feed addresses (`update.json`, `components.json`) never change: installed hubs 1.x and installed
  MovieList versions look for them. Never start a hub executable without arguments or with
  `--setup` from a script or a test.
- The release public key is `scripts/release-keys/movielist-1.pem`, the key the hub pins as
  `movielist-1`. `generate-update-signing-key.js` refuses to replace it: a rotation starts with a
  hub release that trusts the new key.
- Secrets (`update-signing-private.pem`, `serviceAccountKey.json`) live in the sibling folder
  `../MovieListExstension-secrets/`, never in the repository root: Chrome loads the unpacked
  extension from the root, so any file there ships inside the extension and its pages can read it.
- The Extension Hub client in the service worker owns update state (`extensionHub.state` and
  `extensionHub.settings` in `chrome.storage.local`, six-hour checks on its own alarm, the
  journal). `src/background/background.js` loads `hub/hub-client.js`,
  `src/shared/config/hubChannel.js` and `src/shared/services/HubUpdates.js` in its first
  `try` and calls `HubUpdates.start()` there, before anything else can fail. `HubUpdates.js` adds
  what only MovieList knows: busy reasons (the offscreen radio, extension pages answering
  `UPDATE_QUERY_PLAYBACK`, a page that does not answer in 1.5 s; never ordinary tabs), closing
  extension pages before the hub moves the folder, the media player port
  (`mediaPlayerServicePort`), and the one-time migration from 1.7.0: an automatic update turned
  off for the extension or MediaPlayer carries over, and `extension_update_state_v2`,
  `extension_update_settings_v1`, `update_diagnostic_*` and the alarms `checkUpdates`,
  `checkUpdatesSafeRetry`, `checkUpdateOperation` are removed. Until that migration finishes the
  busy reason is `starting`, so nothing updates in the first pass. A new place where a reload
  would destroy work gets its own busy reason there.
- Only the release build updates itself. `hubChannel.js` sets `MOVIELIST_HUB_CHANNEL = null` in the
  repository; `scripts/package-release.js` with `MOVIELIST_HUB_CHANNEL=release` (set only by the
  release workflow) writes `'release'` into the packaged copy, refuses a tag build without it and
  checks `dist/hub/hub-client.js` byte for byte against `hub/`. Other builds only read the hub's
  state and never update, bind or confirm.
- Pages never talk to the hub: they read the client's state (`readHubState` keeps only the state
  of the running version) and send it commands (`sendHubCommand`). What a state says is decided
  in one place, `src/shared/services/HubUpdateView.js` (pure functions returning i18n keys), and
  used by the settings pane (`src/pages/settings/UpdatesPane.js`), the popup banner and
  `HubPrompt`. A command's reply older than the stored state (`updatedAt`) is ignored. A manual
  update refused as `BUSY` only for playback or a silent page asks the user and repeats with
  `force`; `starting` is never waved through. The popup's Close hides one version for a day
  (`updateBannerSnooze`) and does not turn automatic updates off. The automatic update
  toggles apply at once (`setAutoUpdate`, `setComponentAutoUpdate`). With a hub of 2.2.0 or newer
  the hub keeps the choice: the client writes it there and reads it back into `autoUpdate`, so the
  hub's window and every browser show the same switch. With an older hub, or while it does not
  answer, the client keeps the choice itself and hands it over later. Pages know nothing of this.
  The hub updates itself while automatic updates of the extension are on.
- The download depends on the computer: `hubDownload(await chrome.runtime.getPlatformInfo())` in
  `HubUpdateView.js` gives `ExtensionHubSetup.exe` on Windows, `ExtensionHub-mac-arm64.zip` on a Mac
  with an Apple processor and the page of the release elsewhere, where no prompt appears either.
  Interface texts call the program Extension Hub and name no file, except what to do after the
  download. MediaPlayer is for Windows only: `data-windows-only` marks what the settings page drops
  on a Mac, and the hub for macOS does not list it.
  `HubPrompt` loads from Navigation, never in the popup. Tests: `npm run test:hub-updates`
  (`HubUpdates.js`, `HubUpdateView.js`, `HubPrompt`) and `npm run test:component-updates` (the
  catalog, the Suite release and the Updates pane in Chromium, with the real client in an
  unpacked extension). Release steps are in `docs/UPDATER_RELEASE.md`.
