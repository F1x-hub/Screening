// The hub that a MovieList release ships as MovieListSetup.exe.
//
// MovieList does not build the hub: it takes ExtensionHubSetup.exe of the
// version in hub/hub.lock.json from that hub release and publishes the same
// bytes under the asset name MovieListSetup.exe, which hubs 1.x look for in
// components.json.
//
//   node scripts/hub/setup.mjs --out <file>
//
// Nothing is accepted on trust: the lock is signed with the pinned hub key, the
// downloaded file must have the hash and the size from the lock, the hub feed
// of that release (signed with the same key) must list the same hash for the
// version, and the file must answer the component probe as that version.

import { spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HUB_ASSET, HUB_ID, hubFolder, readPinnedKey, readVerifiedLock, releaseFiles, sha256, signatureIsValid } from './lib.mjs';

export const HUB_FEED = 'hub.json';
export const HUB_FEED_SIGNATURE = 'hub.json.sig';

/** What the hub must say about itself to be published as MovieList's updater. */
export const PROBE_IDENTITY = { productId: 'movielist', componentId: 'updater', componentProtocolVersion: 1 };

export function setupUrl(version) {
  return `https://github.com/F1x-hub/ExtensionHub/releases/download/v${version}/${HUB_ASSET}`;
}

/** The hub feed of a release against the lock. Throws when they disagree. */
export function checkFeed(feedBytes, feedSignature, publicKeyPem, lock) {
  if (!signatureIsValid(feedBytes, feedSignature, publicKeyPem))
    throw new Error(`The signature of ${HUB_FEED} of hub ${lock.version} does not verify with the pinned key hub/hub-public.pem.`);
  let feed;
  try {
    feed = JSON.parse(Buffer.from(feedBytes).toString('utf8'));
  } catch {
    throw new Error(`${HUB_FEED} of hub ${lock.version} is not JSON.`);
  }
  if (typeof feed !== 'object' || feed === null || feed.hubId !== HUB_ID) throw new Error(`${HUB_FEED} of hub ${lock.version} is not the feed of ${HUB_ID}.`);
  const expected = lock.files[HUB_ASSET];
  // The feed names its own version at the top and every published version in `releases`.
  const listed = [
    ...(feed.version === lock.version ? [{ version: feed.version, sha256: feed.sha256, size: feed.size }] : []),
    ...(Array.isArray(feed.releases) ? feed.releases.filter((item) => item && item.version === lock.version) : []),
  ];
  if (listed.length === 0) throw new Error(`${HUB_FEED} of hub ${lock.version} does not list version ${lock.version}.`);
  for (const item of listed) {
    if (item.sha256 !== expected.sha256 || item.size !== expected.size)
      throw new Error(`${HUB_FEED} lists another ${HUB_ASSET} for hub ${lock.version} than hub/hub.lock.json.`);
  }
  return feed;
}

/**
 * Downloads ExtensionHubSetup.exe of the locked version and checks it against
 * the lock and the signed feed of that release. Returns the bytes and the lock.
 */
export async function fetchHubSetup({ folder = hubFolder, fetchFn = fetch, wait } = {}) {
  const lock = readVerifiedLock(folder);
  const tag = `v${lock.version}`;
  // Direct links of the release: token is empty on purpose, the files are public.
  const files = await releaseFiles([HUB_ASSET, HUB_FEED, HUB_FEED_SIGNATURE], { tag, token: '', fetchFn, wait });
  const expected = lock.files[HUB_ASSET];
  const bytes = files[HUB_ASSET];
  if (bytes.length !== expected.size) throw new Error(`${HUB_ASSET} of hub ${lock.version} is ${bytes.length} bytes, the lock says ${expected.size}.`);
  if (sha256(bytes) !== expected.sha256) throw new Error(`${HUB_ASSET} of hub ${lock.version} does not have the hash from hub/hub.lock.json.`);
  checkFeed(files[HUB_FEED], files[HUB_FEED_SIGNATURE].toString('utf8'), readPinnedKey(folder), lock);
  return { bytes, lock };
}

/** Problems of a probe answer. Empty means the file is the hub of `version`, serving MovieList. */
export function probeProblems(identity, version) {
  if (typeof identity !== 'object' || identity === null) return ['the component probe did not answer with an object'];
  const problems = [];
  for (const [name, value] of Object.entries({ ...PROBE_IDENTITY, version })) {
    if (identity[name] !== value) problems.push(`${name} is ${JSON.stringify(identity[name])}, expected ${JSON.stringify(value)}`);
  }
  return problems;
}

/** Runs `<file> --component-probe` (it touches no file and opens no window) and checks the answer. */
export function probeHubSetup(file, version, { run = spawnSync } = {}) {
  const probe = run(file, ['--component-probe'], { encoding: 'utf8', timeout: 15000, windowsHide: true });
  if (probe.error) throw new Error(`The component probe of ${file} did not start: ${probe.error.message}`);
  let identity;
  try {
    identity = JSON.parse(probe.stdout);
  } catch {
    throw new Error(`The component probe of ${file} did not answer with JSON.`);
  }
  const problems = probe.status === 0 ? probeProblems(identity, version) : [`exit code ${probe.status}`];
  if (problems.length > 0) throw new Error(`The component probe of ${file} is not accepted: ${problems.join('; ')}.`);
  return identity;
}

/** Downloads, checks and writes the hub to `out`; a file that fails the probe is removed. */
export async function writeHubSetup(out, options = {}) {
  const { bytes, lock } = await fetchHubSetup(options);
  writeFileSync(out, bytes);
  try {
    probeHubSetup(out, lock.version, options);
  } catch (error) {
    rmSync(out, { force: true });
    throw error;
  }
  return lock;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== '--out' || !args[1]) throw new Error('The only argument is --out <file>.');
  const out = resolve(args[1]);
  const lock = await writeHubSetup(out);
  console.log(`${out}: ${HUB_ASSET} of hub ${lock.version} from ${setupUrl(lock.version)}.`);
}
