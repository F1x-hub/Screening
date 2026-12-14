// scripts/hub: the lock of the hub version, its signature, the client files,
// hub:sync and hub:check. Run: npm run test:hub. No network is needed.

import assert from 'node:assert/strict';
import { constants, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkHub } from '../scripts/hub/check.mjs';
import {
  CLIENT_FILES,
  HUB_ASSET,
  LOCK,
  LOCK_SIGNATURE,
  PINNED_KEY,
  hubFolder,
  latestReleaseFiles,
  lockProblems,
  offlineProblems,
  parseLock,
  readVerifiedLock,
  releaseFiles,
  repositoryPaths,
  sha256,
  signatureIsValid,
  sourceProblems,
} from '../scripts/hub/lib.mjs';
import { syncHub } from '../scripts/hub/sync.mjs';

const hubKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const otherKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicPem = hubKey.publicKey.export({ type: 'spki', format: 'pem' });

function signBytes(bytes, key = hubKey) {
  return `${sign('sha256', bytes, { key: key.privateKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_DIGEST }).toString('base64')}\n`;
}

/** A hub release as a set of files: the lock, its signature, the client. */
function release({ version = '2.0.0', client = 'var ExtensionHubClient = {};\n', types = 'export declare const HUB_CLIENT_VERSION: string;\n', change = (lock) => lock, key = hubKey } = {}) {
  const files = { 'hub-client.js': Buffer.from(client), 'hub-client.d.ts': Buffer.from(types) };
  const entry = (bytes) => ({ sha256: sha256(bytes), size: bytes.length });
  const lock = change({
    schemaVersion: 1,
    hubId: 'extension-hub',
    keyId: 'hub-1',
    version,
    protocolVersion: 2,
    publishedAt: '2026-12-13T00:00:00.000Z',
    files: {
      [HUB_ASSET]: entry(Buffer.from(`hub ${version}`)),
      'hub-client.mjs': entry(Buffer.from('export {};\n')),
      'hub-client.d.mts': entry(Buffer.from('export {};\n')),
      ...Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, entry(bytes)])),
    },
  });
  const lockBytes = Buffer.from(`${JSON.stringify(lock, null, 2)}\n`);
  return { ...files, [LOCK]: lockBytes, [LOCK_SIGNATURE]: Buffer.from(signBytes(lockBytes, key)) };
}

/** A hub/ folder with the pinned key; `files` is what already lies in it. */
function folderWith(files = null) {
  const folder = mkdtempSync(join(tmpdir(), 'movielist-hub-'));
  writeFileSync(join(folder, PINNED_KEY), publicPem);
  if (files) for (const [name, bytes] of Object.entries(files)) writeFileSync(join(folder, name), bytes);
  return folder;
}

test('a hub/ folder with a hub release passes the offline check', () => {
  const { problems, lock } = offlineProblems({ folder: folderWith(release()) });
  assert.deepEqual(problems, []);
  assert.equal(lock.version, '2.0.0');
});

test('the real hub/ folder of the repository passes the offline check', () => {
  const { problems, lock } = offlineProblems({ folder: hubFolder, paths: repositoryPaths() });
  assert.deepEqual(problems, []);
  assert.match(lock.version, /^\d+\.\d+\.\d+$/);
});

test('a client edited by hand does not pass', () => {
  const folder = folderWith(release());
  writeFileSync(join(folder, 'hub-client.js'), 'var ExtensionHubClient = { edited: true };\n');
  const { problems } = offlineProblems({ folder });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /hub-client\.js is not the file of hub 2\.0\.0/);
});

test('a lock edited by hand fails its signature', () => {
  const files = release();
  files[LOCK] = Buffer.from(files[LOCK].toString('utf8').replace('2.0.0', '2.0.1'));
  const folder = folderWith(files);
  const { problems, lock } = offlineProblems({ folder });
  assert.equal(lock, null);
  assert.match(problems.join('\n'), /signature of hub\.lock\.json does not verify/);
  assert.throws(() => readVerifiedLock(folder), /The hub lock is not accepted/);
});

test('a lock signed with another key does not pass', () => {
  const { problems } = offlineProblems({ folder: folderWith(release({ key: otherKey })) });
  assert.match(problems.join('\n'), /signature of hub\.lock\.json does not verify/);
});

test('an empty and a broken signature do not pass', () => {
  const bytes = Buffer.from('{}');
  assert.equal(signatureIsValid(bytes, '', publicPem), false);
  assert.equal(signatureIsValid(bytes, 'not base64 !!!', publicPem), false);
  assert.equal(signatureIsValid(bytes, signBytes(bytes), publicPem), true);
  assert.equal(signatureIsValid(bytes, signBytes(bytes), 'not a key'), false);
});

test('a lock of another protocol, another hub, or without the client or the hub is rejected', () => {
  const without = (files, name) => Object.fromEntries(Object.entries(files).filter(([key]) => key !== name));
  const broken = [
    (lock) => ({ ...lock, protocolVersion: 3 }),
    (lock) => ({ ...lock, hubId: 'another-hub' }),
    (lock) => ({ ...lock, schemaVersion: 2 }),
    (lock) => ({ ...lock, version: '2.0' }),
    (lock) => ({ ...lock, files: without(lock.files, 'hub-client.d.ts') }),
    (lock) => ({ ...lock, files: without(lock.files, HUB_ASSET) }),
    (lock) => ({ ...lock, files: { ...lock.files, 'hub-client.js': { sha256: 'abc', size: 10 } } }),
  ];
  for (const change of broken) {
    const files = release({ change });
    assert.throws(() => parseLock(files[LOCK]));
    assert.equal(lockProblems(files[LOCK], files[LOCK_SIGNATURE].toString('utf8'), publicPem).length, 1);
  }
  assert.throws(() => parseLock(Buffer.from('not json')), /is not JSON/);
  assert.throws(() => parseLock(Buffer.from('[]')), /is not an object/);
});

test('an extra file in hub/ and a missing lock are reported', () => {
  const folder = folderWith(release());
  writeFileSync(join(folder, 'hub-client.mjs'), '// the copy for Binder\n');
  assert.match(offlineProblems({ folder }).problems.join('\n'), /hub\/ holds an extra file: hub-client\.mjs/);
  assert.match(offlineProblems({ folder: folderWith() }).problems.join('\n'), /run npm run hub:sync/);
  assert.throws(() => readVerifiedLock(folderWith()), /run npm run hub:sync/);
});

test('without the pinned key the check fails instead of passing', () => {
  const folder = mkdtempSync(join(tmpdir(), 'movielist-hub-'));
  for (const [name, bytes] of Object.entries(release())) writeFileSync(join(folder, name), bytes);
  assert.throws(() => offlineProblems({ folder }), /The pinned hub key .* is missing/);
});

test('hub sources and copies of the client outside hub/ are found', () => {
  const clean = ['hub/hub-client.js', 'hub/hub-client.d.ts', 'hub/hub.lock.json', 'src/shared/services/HubUpdates.js', 'src/shared/services/HubUpdateView.js', 'src/shared/components/HubPrompt.js', 'scripts/hub/lib.mjs', 'scripts/hub/setup.mjs', 'docs/UPDATER_RELEASE.md', 'src/shared/styles/docs.css'];
  assert.deepEqual(sourceProblems(clean), []);
  const dirty = ['native-host/Updater/Program.cs', 'native-host/Updater/MovieListUpdater.csproj', 'src\\shared\\hub-client.js', 'hub/hub-client.mjs', 'public/hub-client.d.ts', 'ExtensionHub.slnx'];
  assert.equal(sourceProblems(dirty).length, dirty.length);
});

test('hub:sync writes the lock, the signature and the client and leaves the key alone', async () => {
  const folder = folderWith();
  const files = release({ version: '2.1.0' });
  const lock = await syncHub({ folder, files });
  assert.equal(lock.version, '2.1.0');
  for (const name of [LOCK, LOCK_SIGNATURE, ...CLIENT_FILES]) assert.ok(readFileSync(join(folder, name)).equals(files[name]), name);
  assert.equal(readFileSync(join(folder, PINNED_KEY), 'utf8'), publicPem);
  assert.deepEqual(readdirSync(folder).filter((name) => name.endsWith('.new')), []);
  assert.deepEqual(offlineProblems({ folder }).problems, []);
});

test('hub:sync writes nothing when the signature or the client disagrees', async () => {
  const before = release({ version: '2.0.0' });
  const cases = [
    release({ version: '2.1.0', key: otherKey }),
    { ...release({ version: '2.1.0' }), 'hub-client.js': Buffer.from('a replaced client\n') },
    release({ version: '2.1.0', change: (lock) => ({ ...lock, protocolVersion: 3 }) }),
  ];
  for (const files of cases) {
    const folder = folderWith(before);
    await assert.rejects(() => syncHub({ folder, files }), /The hub release is not accepted/);
    for (const name of Object.keys(before)) assert.ok(readFileSync(join(folder, name)).equals(before[name]), name);
    assert.deepEqual(readdirSync(folder).filter((name) => name.endsWith('.new')), []);
  }
});

test('hub:sync from the folder of a built release', async () => {
  const from = mkdtempSync(join(tmpdir(), 'movielist-hub-release-'));
  const files = release();
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(from, name), bytes);
  const folder = folderWith();
  await syncHub({ folder, from });
  assert.deepEqual(offlineProblems({ folder }).problems, []);
  mkdirSync(join(from, 'empty'));
  await assert.rejects(() => syncHub({ folder: folderWith(), from: join(from, 'empty') }), /has no hub\.lock\.json/);
});

test('hub:check: a lock behind the latest release does not pass', async () => {
  const old = release({ version: '2.0.0' });
  const fresh = release({ version: '2.1.0' });
  const folder = folderWith(old);
  assert.deepEqual((await checkHub({ folder, latest: old })).problems, []);
  const { problems } = await checkHub({ folder, latest: fresh });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /is not the file of the latest hub release: run npm run hub:sync/);
  // Offline there is no comparison with the release.
  assert.deepEqual((await checkHub({ folder, offline: true, latest: fresh })).problems, []);
});

test('hub:check: the same lock with another signature does not pass', async () => {
  const files = release();
  const folder = folderWith(files);
  const resigned = { ...files, [LOCK_SIGNATURE]: Buffer.from(signBytes(files[LOCK])) };
  // RSA-PSS has a random salt: a second signature of the same lock differs, and both verify.
  assert.notEqual(resigned[LOCK_SIGNATURE].toString(), files[LOCK_SIGNATURE].toString());
  assert.equal((await checkHub({ folder, latest: resigned })).problems.length, 1);
});

function response(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body, arrayBuffer: async () => body };
}

test('with a token the latest release goes through the API and retries after a failure', async () => {
  const calls = [];
  let failures = 2;
  const fetchFn = async (url, options) => {
    calls.push([url, options.headers.authorization, options.headers.accept]);
    if (url.endsWith('/releases/latest')) {
      if (failures > 0) {
        failures -= 1;
        return response(502, null);
      }
      return response(200, { tag_name: 'v2.0.0', assets: [{ name: LOCK, url: 'https://api.github.com/assets/1' }] });
    }
    return response(200, new Uint8Array([1, 2, 3]).buffer);
  };
  const files = await latestReleaseFiles([LOCK], { token: 'token', fetchFn, wait: async () => {} });
  assert.deepEqual([...files[LOCK]], [1, 2, 3]);
  assert.equal(calls.length, 4);
  assert.ok(calls.every(([url, authorization]) => url.startsWith('https://api.github.com/') && authorization === 'Bearer token'));
  assert.equal(calls[3][2], 'application/octet-stream');
});

test('without a token the latest release is taken by direct links', async () => {
  const urls = [];
  const fetchFn = async (url) => {
    urls.push(url);
    return response(200, new Uint8Array([7]).buffer);
  };
  await latestReleaseFiles([LOCK, LOCK_SIGNATURE], { token: '', fetchFn, wait: async () => {} });
  assert.deepEqual(urls, [
    'https://github.com/F1x-hub/ExtensionHub/releases/latest/download/hub.lock.json',
    'https://github.com/F1x-hub/ExtensionHub/releases/latest/download/hub.lock.json.sig',
  ]);
});

test('a release of a tag: direct links of that tag, or the tag endpoint of the API', async () => {
  const urls = [];
  const fetchFn = async (url) => {
    urls.push(url);
    if (url.endsWith('/releases/tags/v2.0.0')) return response(200, { tag_name: 'v2.0.0', assets: [{ name: HUB_ASSET, url: 'https://api.github.com/assets/9' }] });
    return response(200, new Uint8Array([7]).buffer);
  };
  await releaseFiles([HUB_ASSET], { tag: 'v2.0.0', token: '', fetchFn, wait: async () => {} });
  await releaseFiles([HUB_ASSET], { tag: 'v2.0.0', token: 'token', fetchFn, wait: async () => {} });
  assert.deepEqual(urls, [
    'https://github.com/F1x-hub/ExtensionHub/releases/download/v2.0.0/ExtensionHubSetup.exe',
    'https://api.github.com/repos/F1x-hub/ExtensionHub/releases/tags/v2.0.0',
    'https://api.github.com/assets/9',
  ]);
});

test('a network failure fails the check instead of skipping it; 404 is not retried', async () => {
  let calls = 0;
  const down = async () => {
    calls += 1;
    throw new Error('no network');
  };
  await assert.rejects(() => latestReleaseFiles([LOCK], { token: '', fetchFn: down, wait: async () => {} }), /no network/);
  assert.equal(calls, 4);
  calls = 0;
  const missing = async () => {
    calls += 1;
    return response(404, null);
  };
  await assert.rejects(() => latestReleaseFiles([LOCK], { token: '', fetchFn: missing, wait: async () => {} }), /HTTP 404/);
  assert.equal(calls, 1);
  const noAsset = async () => response(200, { tag_name: 'v2.0.0', assets: [] });
  await assert.rejects(() => latestReleaseFiles([LOCK], { token: 'token', fetchFn: noAsset, wait: async () => {} }), /has no file hub\.lock\.json/);
});

test('the client in hub/ is of the version in the lock', () => {
  const lock = JSON.parse(readFileSync(join(hubFolder, LOCK), 'utf8'));
  for (const name of CLIENT_FILES) {
    const firstLine = readFileSync(join(hubFolder, name), 'utf8').split('\n', 1)[0];
    assert.ok(firstLine.includes(`Extension Hub client ${lock.version}.`), `${name}: ${firstLine}`);
  }
  assert.ok(existsSync(join(hubFolder, PINNED_KEY)));
});
