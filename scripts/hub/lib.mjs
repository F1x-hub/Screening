// Shared by hub:sync, hub:check and the release packaging: the lock of the hub
// version, its signature and the client files.
//
// The update hub and the client for extensions live only in
// F1x-hub/ExtensionHub. This repository holds copies from the latest hub
// release: hub/hub.lock.json, its signature and the client. They are never
// edited by hand, only by `npm run hub:sync`.

import { createHash, constants, verify } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const hubFolder = join(repoRoot, 'hub');

export const HUB_REPOSITORY = 'F1x-hub/ExtensionHub';
export const HUB_ID = 'extension-hub';
export const PROTOCOL_VERSION = 2;
export const LOCK = 'hub.lock.json';
export const LOCK_SIGNATURE = 'hub.lock.json.sig';
export const PINNED_KEY = 'hub-public.pem';
/** The hub itself; a MovieList release ships this file as MovieListSetup.exe. */
export const HUB_ASSET = 'ExtensionHubSetup.exe';
/** MovieList takes the IIFE client and its types; the ESM module is Binder's. */
export const CLIENT_FILES = ['hub-client.js', 'hub-client.d.ts'];
/** Everything that may lie in hub/. */
export const HUB_FOLDER_FILES = [PINNED_KEY, LOCK, LOCK_SIGNATURE, ...CLIENT_FILES];

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const SHA256 = /^[0-9a-f]{64}$/;

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The hub's signature: RSA-PSS, SHA-256, salt as long as the digest, base64, over the bytes of the document. */
export function signatureIsValid(documentBytes, signatureText, publicKeyPem) {
  const signature = Buffer.from(String(signatureText).trim(), 'base64');
  if (signature.length === 0) return false;
  try {
    return verify('sha256', documentBytes, { key: publicKeyPem, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_DIGEST }, signature);
  } catch {
    return false;
  }
}

function isFileEntry(entry) {
  return Boolean(entry) && typeof entry.sha256 === 'string' && SHA256.test(entry.sha256) && Number.isInteger(entry.size) && entry.size > 0;
}

/** Parses the lock; throws when it has another shape. */
export function parseLock(lockBytes) {
  let lock;
  try {
    lock = JSON.parse(Buffer.from(lockBytes).toString('utf8'));
  } catch {
    throw new Error('hub.lock.json is not JSON.');
  }
  const problems = [];
  if (typeof lock !== 'object' || lock === null || Array.isArray(lock)) throw new Error('hub.lock.json is not an object.');
  if (lock.schemaVersion !== 1) problems.push(`schemaVersion is ${lock.schemaVersion}, expected 1`);
  if (lock.hubId !== HUB_ID) problems.push(`hubId is ${lock.hubId}, expected ${HUB_ID}`);
  if (typeof lock.version !== 'string' || !VERSION.test(lock.version)) problems.push(`version is ${lock.version}`);
  if (lock.protocolVersion !== PROTOCOL_VERSION) problems.push(`protocolVersion is ${lock.protocolVersion}, the client speaks ${PROTOCOL_VERSION}`);
  if (typeof lock.files !== 'object' || lock.files === null) problems.push('files is missing');
  else
    for (const name of [HUB_ASSET, ...CLIENT_FILES]) {
      if (!isFileEntry(lock.files[name])) problems.push(`files has no ${name} with sha256 and size`);
    }
  if (problems.length > 0) throw new Error(`hub.lock.json: ${problems.join('; ')}.`);
  return lock;
}

/** What is wrong with the lock and its signature. Empty means nothing. */
export function lockProblems(lockBytes, signatureText, publicKeyPem) {
  if (!signatureIsValid(lockBytes, signatureText, publicKeyPem))
    return ['the signature of hub.lock.json does not verify with the pinned key hub/hub-public.pem'];
  try {
    parseLock(lockBytes);
    return [];
  } catch (error) {
    return [error.message];
  }
}

/** The client files of a folder against the lock. */
export function clientProblems(folder, lock) {
  const problems = [];
  for (const name of CLIENT_FILES) {
    const file = join(folder, name);
    if (!existsSync(file)) {
      problems.push(`${name} is missing`);
      continue;
    }
    const bytes = readFileSync(file);
    const entry = lock.files[name];
    if (bytes.length !== entry.size || sha256(bytes) !== entry.sha256)
      problems.push(`${name} is not the file of hub ${lock.version} in the lock (edited by hand, or hub:sync did not finish)`);
  }
  return problems;
}

/** Extra files in hub/: only what hub:sync writes and the pinned key belong there. */
export function folderProblems(folder) {
  if (!existsSync(folder)) return ['the hub/ folder is missing'];
  return readdirSync(folder)
    .filter((name) => !HUB_FOLDER_FILES.includes(name))
    .map((name) => `hub/ holds an extra file: ${name}`);
}

const HUB_SOURCE = /(^|\/)(ExtensionHub\.sln[x]?|hub-client\.(mjs|js|d\.mts|d\.ts))$|\.(cs|csproj)$/;

/** Hub sources and copies of the client outside hub/ among the paths of the repository. */
export function sourceProblems(paths) {
  return paths
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => HUB_SOURCE.test(path) && !(path.startsWith('hub/') && HUB_FOLDER_FILES.includes(path.slice(4))))
    .map((path) => `a hub source or a copy of the client in the repository: ${path}`);
}

/** Paths under git: tracked ones and new ones that are not ignored. */
export function repositoryPaths(root = repoRoot) {
  const output = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, maxBuffer: 64 * 1024 * 1024 });
  return output.toString('utf8').split('\0').filter(Boolean);
}

export function readPinnedKey(folder = hubFolder) {
  const file = join(folder, PINNED_KEY);
  if (!existsSync(file)) throw new Error(`The pinned hub key ${file} is missing. It is put there once from src/Hub/Keys of the hub; hub:sync never writes it.`);
  return readFileSync(file, 'utf8');
}

/** Reads and verifies the lock of a folder; throws with every problem found. */
export function readVerifiedLock(folder = hubFolder) {
  const lockFile = join(folder, LOCK);
  const signatureFile = join(folder, LOCK_SIGNATURE);
  if (!existsSync(lockFile) || !existsSync(signatureFile)) throw new Error('hub/hub.lock.json or its signature is missing: run npm run hub:sync.');
  const lockBytes = readFileSync(lockFile);
  const problems = lockProblems(lockBytes, readFileSync(signatureFile, 'utf8'), readPinnedKey(folder));
  if (problems.length > 0) throw new Error(`The hub lock is not accepted: ${problems.join('; ')}.`);
  return parseLock(lockBytes);
}

/**
 * Everything that is checked without the network: the signature of the lock,
 * the client files, extra files in hub/, hub sources. Returns the lock when it
 * parsed.
 */
export function offlineProblems({ folder = hubFolder, paths = null } = {}) {
  const problems = [...folderProblems(folder)];
  let lock = null;
  const lockFile = join(folder, LOCK);
  const signatureFile = join(folder, LOCK_SIGNATURE);
  if (!existsSync(lockFile) || !existsSync(signatureFile)) problems.push('hub/hub.lock.json or its signature is missing: run npm run hub:sync');
  else {
    const lockBytes = readFileSync(lockFile);
    const found = lockProblems(lockBytes, readFileSync(signatureFile, 'utf8'), readPinnedKey(folder));
    problems.push(...found);
    if (found.length === 0) {
      lock = parseLock(lockBytes);
      problems.push(...clientProblems(folder, lock));
    }
  }
  if (paths) problems.push(...sourceProblems(paths));
  return { problems, lock };
}

// ---- hub releases ----

const ATTEMPTS = 4;

function pause(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function attempt(what, action, { attempts = ATTEMPTS, wait = pause } = {}) {
  let last;
  for (let round = 1; round <= attempts; round += 1) {
    try {
      return await action();
    } catch (error) {
      last = error;
      // 404: the release or the file does not exist, a retry will not help.
      if (error && error.permanent) break;
      if (round < attempts) await wait(1000 * 2 ** (round - 1));
    }
  }
  throw new Error(`${what}: ${last instanceof Error ? last.message : String(last)}`);
}

export function httpError(response) {
  const error = new Error(`HTTP ${response.status}`);
  error.permanent = response.status === 404;
  return error;
}

/**
 * Files of a hub release: the latest one, or the release of `tag` (v2.0.0).
 * With a token (GITHUB_TOKEN in CI) it goes through the GitHub API: without
 * one, shared runners get 60 requests an hour per address. Without a token it
 * uses the direct links of the release.
 */
export async function releaseFiles(names, { tag = null, token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '', fetchFn = fetch, repository = HUB_REPOSITORY, wait } = {}) {
  const files = {};
  const title = tag ? `hub release ${tag}` : 'the latest hub release';
  if (token) {
    const headers = { authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28', 'user-agent': 'hub-sync' };
    const address = `https://api.github.com/repos/${repository}/releases/${tag ? `tags/${tag}` : 'latest'}`;
    const release = await attempt(title, async () => {
      const response = await fetchFn(address, { headers: { ...headers, accept: 'application/vnd.github+json' } });
      if (!response.ok) throw httpError(response);
      return response.json();
    }, { wait });
    for (const name of names) {
      const asset = (release.assets ?? []).find((item) => item.name === name);
      if (!asset) throw new Error(`Hub release ${release.tag_name} has no file ${name}.`);
      files[name] = await attempt(name, async () => {
        const response = await fetchFn(asset.url, { headers: { ...headers, accept: 'application/octet-stream' } });
        if (!response.ok) throw httpError(response);
        return Buffer.from(await response.arrayBuffer());
      }, { wait });
    }
    return files;
  }
  const root = `https://github.com/${repository}/releases/${tag ? `download/${tag}` : 'latest/download'}/`;
  for (const name of names) {
    files[name] = await attempt(name, async () => {
      const response = await fetchFn(root + name, { headers: { 'user-agent': 'hub-sync' } });
      if (!response.ok) throw httpError(response);
      return Buffer.from(await response.arrayBuffer());
    }, { wait });
  }
  return files;
}

/** Files of the latest hub release. */
export function latestReleaseFiles(names, options = {}) {
  return releaseFiles(names, { ...options, tag: null });
}

/** The same files from the folder of a hub release built on this machine (for checks). */
export function localReleaseFiles(names, folder) {
  const files = {};
  for (const name of names) {
    const file = join(folder, name);
    if (!existsSync(file)) throw new Error(`${folder} has no ${name}.`);
    files[name] = readFileSync(file);
  }
  return files;
}
