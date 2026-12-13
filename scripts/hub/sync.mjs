// npm run hub:sync: takes the lock, its signature and the client from the latest hub release.
//
//   node scripts/hub/sync.mjs                  the latest release of F1x-hub/ExtensionHub
//   node scripts/hub/sync.mjs --from <folder>  the folder of a hub release built on this machine
//
// Writes nothing until the signature (with the pinned key hub/hub-public.pem)
// and the hashes of the client agree. The key itself is never touched.

import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CLIENT_FILES, LOCK, LOCK_SIGNATURE, hubFolder, latestReleaseFiles, localReleaseFiles, lockProblems, parseLock, readPinnedKey, sha256 } from './lib.mjs';

export async function syncHub({ from = null, folder = hubFolder, files = null } = {}) {
  const names = [LOCK, LOCK_SIGNATURE, ...CLIENT_FILES];
  const release = files ?? (from ? localReleaseFiles(names, from) : await latestReleaseFiles(names));
  const problems = lockProblems(release[LOCK], release[LOCK_SIGNATURE].toString('utf8'), readPinnedKey(folder));
  if (problems.length > 0) throw new Error(`The hub release is not accepted: ${problems.join('; ')}.`);
  const lock = parseLock(release[LOCK]);
  for (const name of CLIENT_FILES) {
    const entry = lock.files[name];
    if (release[name].length !== entry.size || sha256(release[name]) !== entry.sha256)
      throw new Error(`The hub release is not accepted: ${name} does not match the lock.`);
  }
  // Temporary files first, then renames: an interrupted write leaves no half of a client.
  mkdirSync(folder, { recursive: true });
  for (const name of names) writeFileSync(join(folder, `${name}.new`), release[name]);
  for (const name of names) renameSync(join(folder, `${name}.new`), join(folder, name));
  return lock;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const fromAt = args.indexOf('--from');
  const from = fromAt >= 0 ? args[fromAt + 1] : null;
  if (fromAt >= 0 && !from) throw new Error('--from expects the folder of a hub release.');
  if (args.length !== (fromAt >= 0 ? 2 : 0) || fromAt > 0) throw new Error('The only argument is --from <folder>.');
  const lock = await syncHub({ from: from ? resolve(from) : null });
  console.log(`hub/: the lock and the client of hub ${lock.version}${from ? ` from ${resolve(from)}` : ' from the latest release'}.`);
}
