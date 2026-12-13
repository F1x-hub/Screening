# Windows updater and Hub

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
  `hub-client.d.ts`); nothing loads the client yet. `npm run hub:check` (`scripts/hub/`) verifies
  the signature and the hashes, fails on a `.cs`, a `.csproj` or a copy of the client outside
  `hub/`, and compares the lock with the latest hub release; it runs on every push and pull
  request and first in the release workflow. `npm run test:hub` covers these scripts.
- `com.movielist.updater` is served by Extension Hub. For MovieList it validates signed metadata,
  stages ZIPs, replaces the unpacked directory through one recovery directory and confirms
  activation before cleanup. It never accepts shell commands or arbitrary paths from the
  extension, and a hub never replaces itself with an older one. What the hub must keep answering
  to this extension's protocol v1 is pinned in the hub repository (`contracts/movielist-v1`),
  not by tests here. The signed lock is the only updater version source in this repository, and
  signed feeds keep the 1.1.4 `minUpdaterVersion` floor.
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
- `UpdateService` owns update state in the extension. Manual updates ask for confirmation when
  playback is detected, and automatic ones wait for a safe moment. Only extension-owned playback
  counts (extension pages via `UPDATE_QUERY_PLAYBACK`, the offscreen radio); never scan ordinary
  tabs. Keep `checkUpdates` alive across worker restarts (create it only when missing), treat
  only an unexpired `deferredUntil` as a deferral, and let the six-hour `nextCheckAt` throttle the
  metadata download, not the install of a release already found. Diagnostics exclude metadata
  bodies, signatures and signed URL query parameters. Component checks use the separately signed
  `components.json`; a component's `recovery_required` never blocks extension updates, and an
  absent Suite is installed only on an explicit request. While the host runs a component worker
  it refuses the extension's `apply` (`UPDATE_IN_PROGRESS`); that is a queue, not a failure:
  `UpdateService` records `waiting_for_component`, retries on `checkUpdatesSafeRetry` every
  minute and installs once the worker is done. `syncNativeOperation` must not replace that wait
  with the host's finished journal of an earlier extension update.
- `ExtensionHubSetup.exe` from the hub's releases is the single download (`SETUP_URL` in
  `HubPrompt.js` and `UpdateService.js`, and `README.md`); interface texts call the program
  Extension Hub. `HubPrompt` loads from Navigation, never in the popup. Release steps are in
  `docs/UPDATER_RELEASE.md`.
