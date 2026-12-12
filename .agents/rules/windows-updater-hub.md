# Windows updater and Hub

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- `com.movielist.updater` (`native-host/Updater`) validates signed metadata, stages ZIPs, replaces
  the unpacked directory through one recovery directory and confirms activation before cleanup.
  It never accepts shell commands or arbitrary paths from the extension; setup and apply take
  named locks, and older Setup binaries cannot downgrade it. `MovieListUpdater.csproj` `<Version>`
  is the only updater version source, and signed feeds keep the 1.1.4 `minUpdaterVersion` floor.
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
- `MovieListSetup.exe` is the single download. The Hub (WebView2 on a private origin) reuses the
  extension's `theme.css` and `tokens.css`, and `HubPrompt` loads from Navigation, never in the
  popup. Release steps are in `docs/UPDATER_RELEASE.md`.
