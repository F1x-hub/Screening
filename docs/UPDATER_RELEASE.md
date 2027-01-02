# Updater release

The extension is distributed as an unpacked Chrome installation. Users download only
Extension Hub, from
`https://github.com/F1x-hub/ExtensionHub/releases/latest/download/`: `ExtensionHubSetup.exe`
for Windows, `ExtensionHub-mac-arm64.zip` (since hub 2.2.0) for a Mac with an Apple processor.
Both install the same signed release of the extension; nothing in this repository is built for
macOS, and `components.json` never mentions it.
On first run the hub downloads the latest signed
extension release, validates its signature, size, SHA-256, archive paths and manifest
key, installs it and registers the Native Messaging host; Chrome still needs one manual
**Load unpacked** action because it does not let programs add unpacked extensions.
Later versions are found by the extension and installed by the hub after a safe
playback check, which waits only for the extension's own playback (its pages and the
radio): ordinary tabs are untouched by an update and never hold it back.
Settings also expose a manual action that uses the same signed production path as
automatic updates. It never accepts a path from the UI and never installs a release
that is equal to or older than the installed version.

## Where the hub comes from

The hub is not built in this repository. It is Extension Hub from
`F1x-hub/ExtensionHub`, shared with Binder; this repository holds no hub sources
(`native-host/` is gone) and `hub:check` fails when a `.cs`, a `.csproj` or a copy of
the hub client appears outside `hub/`.

The update hub and the client for extensions live only in `F1x-hub/ExtensionHub`.
Binder and MovieList hold identical `hub/hub.lock.json` and `hub/hub.lock.json.sig`,
byte for byte the files of the latest hub release, and the client files with the
hashes from the lock. They change only through `npm run hub:sync`, never by hand. CI
does not build an extension release with a stale lock. Extension repositories hold no
hub sources. When a new hub is released, both extensions are synchronized the same day.

- `hub/hub-public.pem` is the pinned hub key. `hub:sync` never writes it; the lock's
  signature (RSA-PSS, SHA-256) is verified with it.
- `hub/hub.lock.json` names the hub version, the protocol and the SHA-256 and size of
  `ExtensionHubSetup.exe` and of the client files. `hub/hub-client.js` (IIFE, global
  `ExtensionHubClient`) and `hub/hub-client.d.ts` are the client for protocol v2. Since
  1.8.0 the service worker runs it through `src/shared/services/HubUpdates.js`, and the
  settings page and the popup read its state; `npm run copy-hub` puts it in `dist/hub/`.
- Only the archive the release workflow builds updates itself. The workflow sets
  `MOVIELIST_HUB_CHANNEL=release` for `npm run package-release`, which writes `'release'`
  into the packaged `src/shared/config/hubChannel.js`, refuses to package a tag without
  it and checks the packaged client byte for byte against `hub/`. In the repository the
  channel is `null`: development and local builds only read the hub's state.
- `npm run hub:sync` takes the lock, its signature and the client from the latest hub
  release and writes them only when the signature and the hashes agree.
- `npm run hub:check` verifies the signature, the client hashes, that `hub/` holds no
  extra file, that the repository holds no hub sources, and that the lock and its
  signature are byte-equal to the latest hub release (`--offline` skips only that last
  comparison). It runs on every push and pull request (`.github/workflows/hub-check.yml`)
  and as the first step of the release workflow.
- `.github/workflows/hub-sync.yml` runs `hub:sync` when the hub repository signals a
  release, once a day and on demand, and opens and merges a pull request when `hub/`
  changed. With the optional secret `HUB_SYNC_TOKEN` the pull request is opened with
  that token so that its own checks run.

A MovieList release still carries `MovieListSetup.exe`: it is `ExtensionHubSetup.exe`
of the locked version, byte for byte, under the name installed hubs 1.x look for in
`components.json` and that already installed MovieList versions link to. The hub does
not look at its own file name. `scripts/package-release.js` runs `scripts/hub/setup.mjs`,
which downloads the file from
`https://github.com/F1x-hub/ExtensionHub/releases/download/v<version>/ExtensionHubSetup.exe`,
checks its size and SHA-256 against the signed lock, checks that the signed `hub.json`
of that hub release lists the same hash for the version, and runs
`--component-probe` (it must answer `productId` `movielist`, `componentId` `updater`,
`componentProtocolVersion` 1 and the locked version). Never run a hub executable
without arguments or with `--setup` from a script: that opens its window and installs it.

A MovieList release that lists hub 2.0.0 or newer as `updater` makes every installed
hub 1.2.x replace itself with it and migrate its registrations. There is no way back
from that, so the first such release waits for the migration check on a clean Windows
(Windows Sandbox) described in the hub repository.

Setup is persistent per Windows user: it registers the Native Messaging host for
Chrome and Edge and does not need to be run after a reboot or for each release. The
host is started by the browser only when the extension sends a request; no permanent
MovieList updater process or Windows startup entry is required. Only one Setup window
and one file-replacement operation may run at a time. During replacement, one
temporary recovery directory is kept and removed after the new version is confirmed;
it is not a growing backup history.

Before the replacement starts, the host writes a one-time `HKCU\...\RunOnce`
recovery command for the current operation. It is removed after confirmation or
rollback and is not a permanent startup process. If Windows or the browser stops
mid-replacement, the next user logon can restore the previous extension folder;
when restoration is impossible, the updater reports `RECOVERY_REQUIRED` and blocks
another replacement until the journal is repaired.

The signed `hub/hub.lock.json` is the only updater version source in this repository:
`generate-component-metadata.js` writes the `updater` component with the lock's
version, requires `MovieListSetup.exe` to have the lock's hash and validates its
probe. A hub never replaces itself with an older one.

The floors are per entry. Since 1.8.0 the extension speaks protocol v2, so the
extension entry of signed `update.json` and of the component catalog carries
`minUpdaterVersion` 2.1.0 (`MIN_UPDATER_VERSION` in `generate-update-metadata.js`,
`EXTENSION_MIN_UPDATER_VERSION` in `generate-component-metadata.js`). The `updater` and
`mediaPlayerSuite` entries keep 1.1.4 (`COMPONENT_MIN_UPDATER_VERSION`). A hub older than
2.1.0 therefore first updates itself through the `updater` entry and takes MovieList
1.8.0 at its next check; MovieList 1.7.0 does that on its own over protocol v1, and hub
2.1.0 writes the activation proof for that apply too, so 1.8.0 confirms it over v2.
Never raise the `updater` floor: a hub below it could not update itself any more and
would need a manual Setup run.

The hardened updater requires a hub (formerly `MovieListSetup.exe`) of version 1.1.4 or newer. A user
who already connected an older Setup must run the current Setup once, select the same
extension folder, and click **Connect automatic updates**. This is a one-time
migration; future extension releases do not require reinstalling the Setup executable.
Component capability migration also supports legacy 1.1.4 installations: current
Setup repairs an equal-version host only when its component probe is missing.

The release key pair exists and is not regenerated. Its public half is
`scripts/release-keys/movielist-1.pem`; the hub pins the same key as
`src/Hub/Keys/movielist-1.pem` and accepts MovieList feeds only with it, and
`generate-update-metadata.js` and `generate-component-metadata.js` refuse a signing
secret that does not match it. The private half is the GitHub Actions secret
`UPDATE_SIGNING_PRIVATE_KEY`; a local copy belongs only in
`../MovieListExstension-secrets/`, outside the repository: Chrome loads the unpacked
extension from the repository root, so a key there would ship inside the extension.
Never commit the private file.

`node scripts/generate-update-signing-key.js` refuses to run while either key file
exists. A new key would sign releases that no installed hub accepts, so a rotation
starts with a hub release that trusts the new key.

To publish a version:

1. Update the extension `manifest.json` to a three-component Chrome version such as `1.3.3`.
   Finalize `src/shared/config/whatsNew.js` for that exact version: move the approved
   `next` draft to the real version, remove `draft`, and supply 3–6 short highlights
   in Russian and English. For a deliberately quiet patch, add an explicit
   `skipAnnouncement: true` entry instead. Run `node scripts/validate-whats-new.cjs`.
   Drafts remain preview-only and are never treated as published announcements.
   The six bilingual highlights approved by the owner on 2026-10-10 are published
   under `1.3.6`, with their approved text unchanged.
2. Commit the change and create a matching tag such as `v1.3.3`.
3. Push the tag. `.github/workflows/release.yml` first checks that `hub/` is the
   latest hub release (run `npm run hub:sync` and commit before tagging if it is
   not), then builds the extension, removes local configuration, takes the hub of
   the locked version as `MovieListSetup.exe`, and signs the immutable release
   metadata.
   The workflow uses Node 24, because the tests need `navigator.locks`, which Node 22
   lacks, and installs Java 21 and the Firebase CLI for the test of the Firestore rules
   and the packages of `functions/` for the tests of Cloud Functions.
   The workflow installs Chromium before browser regressions and builds the
   GitHub release description from that exact version's `CHANGELOG.md` block
   with `scripts/create-release-notes.cjs`; it preserves the project's headings
   and links to the previous version's comparison instead of generating commit noise.
4. Give users `ExtensionHubSetup.exe` for the one-time connection. They select the
   folder containing `manifest.json`, then load that same folder in Chrome.
   If Chrome was already open while setup registered the Native Messaging host,
   fully restart Chrome before testing the extension connection.

The Native Messaging manifest uses the exact extension origin with a trailing `/`;
wildcards are not valid in `allowed_origins`. The release workflow also runs the
regression and updater contract tests, verifies that the signing secret matches the
release public key `scripts/release-keys/movielist-1.pem`, and publishes assets through a draft release
before making the release visible. The ZIP is validated to contain a root-level
`manifest.json` and no `./`-prefixed paths so Windows Explorer can display it.

The signed metadata keeps the GitHub release URL for compatibility and adds the
Firebase Hosting mirror at
`https://movielistdb-13208-updates.web.app/updates/latest/MovieList-extension-latest.zip`.
`assetUrls` lists GitHub first and the mirror second, and the Native Host tries
them in that order with bounded retries, while checking the signed size and
SHA-256 before extraction. The mirror is a fallback: an installation downloads
from Firebase Hosting only when GitHub cannot deliver the archive, so ordinary
updates do not spend the Hosting transfer quota. Releases up to 1.5.4 listed the
mirror first, and every installation downloaded each of them from it; installed
updaters follow the order in the metadata, so the change needs no updater
release. Where GitHub is unreachable, an update first waits out its attempts (up
to three, 15 seconds each for the response headers) and then uses the mirror.
The release job still downloads the published mirror archive once to compare it
with the release artifact.

The release archive carries no source maps: `scripts/package-release.js` removes
every `*.map` file and the `sourceMappingURL` line of each script from `dist`
before packing (`scripts/strip-source-maps.cjs`). `npm run build` still writes
them for local debugging.

The release workflow
copies only the newest extension ZIP, metadata and signature to a dedicated
Hosting site using `firebase.updates.json`. `MovieListSetup.exe` remains in the
GitHub release because Spark blocks Windows executable files. Ordinary player deployments do not
touch this site. Configure `FIREBASE_SERVICE_ACCOUNT` (service account JSON with
Hosting deployment and version deletion permissions) in GitHub Actions. Create
the site `movielistdb-13208-updates` in project `movielistdb-13208` once before the
first release. Hosting must permit EXE distribution (Spark restricts executable
files). No credentials are stored in this repository.

The service account used by GitHub Actions must have the project roles
`roles/firebasehosting.admin` and `roles/serviceusage.apiKeysViewer`. The first
role permits Hosting deployment and version cleanup; the second is required by
the Firebase CLI when it reads project configuration.

The repository secret must contain the complete JSON object, including
`project_id`, `client_email`, and `private_key`. Add it in GitHub under
**Settings → Secrets and variables → Actions → New repository secret** with the
exact name `FIREBASE_SERVICE_ACCOUNT`; do not paste the JSON into the workflow.
The release job validates this secret before creating a draft release, and a
rerun resumes a draft left by an interrupted job. If the selected tag already
has a published non-prerelease, the job replaces only that release's generated
generated assets with the files built from the current tag; this supports
recovering an interrupted or stale release without creating a second version.
Prereleases are rejected. The error
`The GitHub Action workflow must specify exactly one of "workload_identity_provider" or "credentials_json"`
means that `FIREBASE_SERVICE_ACCOUNT` was empty or unavailable to the workflow.
The workflow uses the service-account key file for Firebase CLI authentication
and exchanges a short-lived JWT directly with Google's OAuth endpoint for the
Hosting cleanup API. It therefore does not require granting the service account
the `roles/iam.serviceAccountTokenCreator` role on itself.
Firebase authentication and the short-lived token exchange run before a GitHub
draft is created; transient OAuth failures receive three total attempts.

The extension retries each metadata file up to three total attempts, then fetches
both metadata and signature from the mirror. The Native Host verifies the signature
before trusting any download. Existing installations must run the 1.1.4 Setup once;
old extensions without metadata fallback need the mirror ZIP installed manually
if GitHub is entirely unreachable during migration.

Release jobs are serialized. Mirror preparation rejects older versions and different
ZIP content for the same version, and fails closed when the deployed version cannot
be read. After deployment, public files are downloaded and compared with local
release artifacts. Cleanup deletes only finalized historical versions on the dedicated
site, excluding the active version and rechecking its identity before each deletion.
The retention setting is also bounded to one previous release (the API minimum);
explicit deletion removes older archive content. Storage reclamation may be asynchronous.
Do not publish manually to this site concurrently with a release job.

HTTP 404 and integrity failures switch sources immediately. Transient network and
408/429/5xx failures retry up to three attempts per source; disk write failures stop
the operation. Header waits are bounded to 15 seconds, idle reads to 30 seconds,
each transfer to two minutes and the download operation to ten minutes.

## Component updates

`components.json` and `components.json.sig` are a separate RSA-PSS/SHA-256 signed
stable catalog. Each component has its own version, exact immutable GitHub asset
URL, SHA-256, size and compatibility requirement. The old `update.json` feed is
still published for older extension clients. A missing component catalog does not
disable that feed. Component checks run even when the extension is current.
The component floor remains 1.1.4 independently of newer updater versions; change
it only for a real protocol compatibility change.

Settings show the hub and the Suite as two cards. The Suite has its own automatic
update switch, on by default; the hub updates itself while automatic updates of the
extension are on. The Extension Hub client decides when to update (it waits while the
extension's radio or a video plays, or an extension page does not answer); the hub
applies the signed component. An absent,
damaged or unversioned Suite is installed or repaired only on an explicit user action
(hub **Установить плеер**, or Settings
**Установить**): the hub downloads the signed Setup and starts its interactive wizard,
which elevates itself and keeps the original user. A component journal in
`recovery_required` never blocks extension updates; a new explicit attempt or
**Сбросить ошибку** (`dismiss_component`) replaces it. An extension swap that Chrome
does not activate is closed by the extension (`abandon`) or expires after 24 hours.
The native updater inventories the exact HKLM-registered Suite and committed
`current/suite-version.json`; missing Suites are skipped and unknown legacy
versions require a one-time full manual Setup. The current hub upgrades a
legacy equal-version 1.1.4 host only when it lacks the component capability probe.
A new `updater` descriptor needs a strictly greater hub version; the catalog script
refuses a downgrade.

A full Suite Setup installs `MediaPlayerSuiteUpdateService` as SYSTEM, preserving
the original user's SID and per-user DPAPI/Native Messaging registration. Its
protected named pipe accepts only status and signed Suite descriptors from that
owner; the broker downloads and verifies the fixed installer itself. No caller
command or executable/destination path is accepted. Background updates never ask
for UAC. A missing broker requires manual setup/elevation; its version must not be
guessed from an HTTP failure. A known stopped service is updated only when there
is no listener or orphan server, probed temporarily and returned to stopped.

Suite upgrades gate new playback and download resumes before draining viewers,
snapshot the closed database/WAL and configuration, rename the old runtime on the
same volume and commit only after the registered service's process ancestry and
version/build readiness match. Failed activation restores the old runtime, broker,
configuration and database. Downloads and the saved download folder are preserved.
The detached protected worker survives the broker service's stop/replacement.
Temporary pipe connection/read timeouts during that replacement remain retryable
until the operation deadline. Activation and stopped-service checks read the
validated port from the protected installed environment configuration.

A healthy full manual Setup can reconcile a previous `recovery_required` journal
after the installer exits. Reconciliation requires a fresh committed manual
transaction, matching runtime identity and the actual service state; it preserves
the failed-operation diagnostic instead of replaying its installer. Work caches
retain active/recovery operations and bounded terminal rollback/diagnostic files;
safe later operations prune obsolete GUID work directories without following
reparse points. Independent preference writes use an origin-wide Web Lock shared
by Settings pages and the service worker.

`npm run package-release` downloads and verifies the hub of the locked version and
writes it as `MovieListSetup.exe`. With the production signing
secret configured, `npm run generate-component-metadata` signs the catalog and
validates that file's hash and probe against the lock. An extension-only release preserves the
previous verified Suite descriptor and its original immutable URL. To include a
Suite, explicitly provide these release-environment values before packaging and
signing:

```text
MEDIAPLAYER_SUITE_ASSET=<fresh MediaPlayerSuiteSetup.exe absolute path>
MEDIAPLAYER_SUITE_VERSION=<actual Suite package.json and Inno AppVersion>
MEDIAPLAYER_SUITE_API_MAJOR=1
MEDIAPLAYER_SUITE_BUILD_ID=<buildId from that bundle-version.json>
```

The release workflow does not build the sibling MediaPlayer repository. Deliver a
Suite release through the pinned staging step instead of setting these variables:

1. In MediaPlayer, raise the version in `package.json`, the root of
   `package-lock.json` and `AppVersion` in `installer/MediaPlayerSuite.iss`, then run
   `npm run build-windows-bundle` and compile the Inno script.
2. In this repository run, with a GitHub token that may create releases:

   ```text
   node scripts/suite-release.cjs stage <MediaPlayer>/.artifacts/installer/MediaPlayerSuiteSetup.exe <MediaPlayer>/.artifacts/windows-suite/bundle-version.json
   ```

   It uploads the installer to the prerelease `suite-v<version>` (which never matches
   the `v*.*.*` trigger and never becomes "latest") and writes `release/suite.json`
   with the version, API major, build ID, size and SHA-256.
3. Commit `release/suite.json` with the extension release and push the tag. The
   "Stage pinned MediaPlayer Suite" step downloads the installer only when its version
   is newer than the published catalog, rejects any size or SHA-256 mismatch, and
   exports the `MEDIAPLAYER_SUITE_*` variables for signing and upload. Later
   extension-only releases keep the signed Suite descriptor and its original URL.

The release workflow uploads both catalog files and the verified Suite asset. Never
reuse a published Suite version for different installer bytes. Verify both native
public keys (`scripts/release-keys/movielist-1.pem`, which the hub pins as
`movielist-1`, and MediaPlayer update-host `ReleaseKeys.PublicKey`)
match before a Suite release. Key rotation requires an explicit migration of both
trust roots; do not regenerate a key as ordinary release housekeeping.

Run `npm run test:component-updates`, `npm run test:updater-setup`, `npm run test:hub`,
`npm run test:hub-updates` and the MediaPlayer upgrade/broker fixtures before release.
The hub's own behaviour is tested in the hub repository: protocol v1 for MovieList
1.7.0 and older (`contracts/movielist-v1`), protocol v2 and the shared client
(`contracts/client-v2`, `client/`), and `tests/Hub.Tests`. Local build and fixture success do not
establish clean-machine installation, cross-account UAC behavior or a published
signed update round trip.
