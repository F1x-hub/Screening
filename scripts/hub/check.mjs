// npm run hub:check: this repository holds exactly the latest hub release.
//
//   node scripts/hub/check.mjs             everything, with the comparison against the latest release on GitHub
//   node scripts/hub/check.mjs --offline   no network: the signature, the hashes of the client, extra files, hub sources
//
// The network check is never skipped: after its retries it fails.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LOCK, LOCK_SIGNATURE, hubFolder, latestReleaseFiles, offlineProblems, repositoryPaths } from './lib.mjs';

export async function checkHub({ offline = false, folder = hubFolder, paths = null, latest = null } = {}) {
  const { problems, lock } = offlineProblems({ folder, paths });
  if (offline || !lock) return { problems, lock };
  const release = latest ?? (await latestReleaseFiles([LOCK, LOCK_SIGNATURE]));
  for (const name of [LOCK, LOCK_SIGNATURE]) {
    if (!readFileSync(join(folder, name)).equals(release[name]))
      problems.push(`hub/${name} is not the file of the latest hub release: run npm run hub:sync`);
  }
  return { problems, lock };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.some((argument) => argument !== '--offline')) throw new Error('The only argument is --offline.');
  const offline = args.includes('--offline');
  const { problems, lock } = await checkHub({ offline, paths: repositoryPaths() });
  if (problems.length > 0) {
    console.error(`hub:check failed:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
    process.exit(1);
  }
  console.log(`hub:check: the client and the lock of hub ${lock.version}${offline ? ' (not compared with GitHub)' : ', equal to the latest release'}.`);
}
