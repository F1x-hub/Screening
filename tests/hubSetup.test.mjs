// scripts/hub/setup.mjs: the hub a MovieList release ships as MovieListSetup.exe.
// A fake fetch and a key pair generated here; no network and no hub is started.
// Run: npm run test:hub.

import assert from 'node:assert/strict';
import { constants, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HUB_ASSET, LOCK, LOCK_SIGNATURE, PINNED_KEY, sha256 } from '../scripts/hub/lib.mjs';
import { HUB_FEED, HUB_FEED_SIGNATURE, checkFeed, fetchHubSetup, probeHubSetup, probeProblems, setupUrl, writeHubSetup } from '../scripts/hub/setup.mjs';

const hubKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const otherKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicPem = hubKey.publicKey.export({ type: 'spki', format: 'pem' });

function signBytes(bytes, key = hubKey) {
  return `${sign('sha256', bytes, { key: key.privateKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_DIGEST }).toString('base64')}\n`;
}

const entry = (bytes) => ({ sha256: sha256(bytes), size: bytes.length });
const setupBytes = Buffer.from('MZ the hub 2.0.0');

/** A hub/ folder locked on `version` and the files of that hub release. */
function world({ version = '2.0.0', setup = setupBytes, feedChange = (feed) => feed, feedKey = hubKey } = {}) {
  const lock = {
    schemaVersion: 1,
    hubId: 'extension-hub',
    keyId: 'hub-1',
    version,
    protocolVersion: 2,
    publishedAt: '2026-12-13T00:00:00.000Z',
    files: {
      [HUB_ASSET]: entry(setupBytes),
      'hub-client.mjs': entry(Buffer.from('export {};\n')),
      'hub-client.js': entry(Buffer.from('var ExtensionHubClient = {};\n')),
      'hub-client.d.mts': entry(Buffer.from('export {};\n')),
      'hub-client.d.ts': entry(Buffer.from('export {};\n')),
    },
  };
  const lockBytes = Buffer.from(`${JSON.stringify(lock, null, 2)}\n`);
  const folder = mkdtempSync(join(tmpdir(), 'movielist-hub-setup-'));
  writeFileSync(join(folder, PINNED_KEY), publicPem);
  writeFileSync(join(folder, LOCK), lockBytes);
  writeFileSync(join(folder, LOCK_SIGNATURE), signBytes(lockBytes));
  const feed = feedChange({
    schemaVersion: 1,
    hubId: 'extension-hub',
    keyId: 'hub-1',
    version,
    assetName: HUB_ASSET,
    assetUrl: setupUrl(version),
    ...entry(setupBytes),
    publishedAt: '2026-12-13T00:00:00.000Z',
    releases: [{ version, ...entry(setupBytes) }],
  });
  const feedBytes = Buffer.from(`${JSON.stringify(feed, null, 2)}\n`);
  const root = `https://github.com/F1x-hub/ExtensionHub/releases/download/v${version}/`;
  const served = { [root + HUB_ASSET]: setup, [root + HUB_FEED]: feedBytes, [root + HUB_FEED_SIGNATURE]: Buffer.from(signBytes(feedBytes, feedKey)) };
  const urls = [];
  const fetchFn = async (url) => {
    urls.push(url);
    const bytes = served[url];
    if (!bytes) return { ok: false, status: 404 };
    return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
  };
  return { folder, lock, fetchFn, urls, wait: async () => {} };
}

const goodProbe = (version = '2.0.0') => ({ status: 0, stdout: JSON.stringify({ productId: 'movielist', componentId: 'updater', version, protocolVersion: 1, componentProtocolVersion: 1, hubId: 'extension-hub' }) });

test('the hub of the locked version is downloaded from its release and accepted', async () => {
  const { folder, fetchFn, urls, wait } = world();
  const { bytes, lock } = await fetchHubSetup({ folder, fetchFn, wait });
  assert.ok(bytes.equals(setupBytes));
  assert.equal(lock.version, '2.0.0');
  assert.equal(urls[0], 'https://github.com/F1x-hub/ExtensionHub/releases/download/v2.0.0/ExtensionHubSetup.exe');
  assert.equal(urls[0], setupUrl('2.0.0'));
  assert.deepEqual(urls.slice(1), [
    'https://github.com/F1x-hub/ExtensionHub/releases/download/v2.0.0/hub.json',
    'https://github.com/F1x-hub/ExtensionHub/releases/download/v2.0.0/hub.json.sig',
  ]);
});

test('a hub with another hash or another size is rejected', async () => {
  const sameSize = Buffer.from(setupBytes);
  sameSize[3] ^= 1;
  let { folder, fetchFn, wait } = world({ setup: sameSize });
  await assert.rejects(() => fetchHubSetup({ folder, fetchFn, wait }), /does not have the hash from hub\/hub\.lock\.json/);
  ({ folder, fetchFn, wait } = world({ setup: Buffer.concat([setupBytes, Buffer.from('!')]) }));
  await assert.rejects(() => fetchHubSetup({ folder, fetchFn, wait }), /bytes, the lock says/);
});

test('a feed signed with another key, or naming another file for the version, is rejected', async () => {
  let { folder, fetchFn, wait } = world({ feedKey: otherKey });
  await assert.rejects(() => fetchHubSetup({ folder, fetchFn, wait }), /signature of hub\.json of hub 2\.0\.0 does not verify/);
  const other = entry(Buffer.from('MZ another hub'));
  ({ folder, fetchFn, wait } = world({ feedChange: (feed) => ({ ...feed, releases: [{ version: '2.0.0', ...other }] }) }));
  await assert.rejects(() => fetchHubSetup({ folder, fetchFn, wait }), /lists another ExtensionHubSetup\.exe for hub 2\.0\.0/);
  ({ folder, fetchFn, wait } = world({ feedChange: (feed) => ({ ...feed, ...other }) }));
  await assert.rejects(() => fetchHubSetup({ folder, fetchFn, wait }), /lists another ExtensionHubSetup\.exe for hub 2\.0\.0/);
  ({ folder, fetchFn, wait } = world({ feedChange: (feed) => ({ ...feed, version: '2.1.0', releases: [{ version: '2.1.0', ...other }] }) }));
  await assert.rejects(() => fetchHubSetup({ folder, fetchFn, wait }), /does not list version 2\.0\.0/);
  ({ folder, fetchFn, wait } = world({ feedChange: (feed) => ({ ...feed, hubId: 'another-hub' }) }));
  await assert.rejects(() => fetchHubSetup({ folder, fetchFn, wait }), /is not the feed of extension-hub/);
});

test('a newer feed that still lists the locked version with the same file is accepted', () => {
  const { lock } = world();
  const feed = { hubId: 'extension-hub', version: '2.1.0', ...entry(Buffer.from('MZ the hub 2.1.0')), releases: [{ version: '2.1.0', ...entry(Buffer.from('MZ the hub 2.1.0')) }, { version: '2.0.0', ...entry(setupBytes) }] };
  const bytes = Buffer.from(JSON.stringify(feed));
  assert.equal(checkFeed(bytes, signBytes(bytes), publicPem, lock).version, '2.1.0');
  assert.throws(() => checkFeed(Buffer.from('not json'), signBytes(Buffer.from('not json')), publicPem, lock), /is not JSON/);
});

test('a lock that fails its signature stops the download before any request', async () => {
  const { folder, fetchFn, urls, wait } = world();
  writeFileSync(join(folder, LOCK), readFileSync(join(folder, LOCK), 'utf8').replace('"2.0.0"', '"2.0.1"'));
  await assert.rejects(() => fetchHubSetup({ folder, fetchFn, wait }), /The hub lock is not accepted/);
  assert.deepEqual(urls, []);
});

test('a missing release fails the packaging', async () => {
  const { folder, wait } = world();
  await assert.rejects(() => fetchHubSetup({ folder, fetchFn: async () => ({ ok: false, status: 404 }), wait }), /ExtensionHubSetup\.exe: HTTP 404/);
});

test('the probe must name MovieList, the updater, protocol 1 and the locked version', () => {
  assert.deepEqual(probeProblems(JSON.parse(goodProbe().stdout), '2.0.0'), []);
  assert.equal(probeProblems(JSON.parse(goodProbe('2.0.1').stdout), '2.0.0').length, 1);
  assert.equal(probeProblems({ productId: 'binder', componentId: 'hub', componentProtocolVersion: 2, version: '2.0.0' }, '2.0.0').length, 3);
  assert.equal(probeProblems(null, '2.0.0').length, 1);

  const calls = [];
  const run = (file, args, options) => {
    calls.push([file, args, options.windowsHide]);
    return goodProbe();
  };
  assert.equal(probeHubSetup('C:/x/MovieListSetup.exe', '2.0.0', { run }).componentId, 'updater');
  assert.deepEqual(calls, [['C:/x/MovieListSetup.exe', ['--component-probe'], true]]);
  assert.throws(() => probeHubSetup('x.exe', '2.0.0', { run: () => goodProbe('1.2.4') }), /version is "1\.2\.4", expected "2\.0\.0"/);
  assert.throws(() => probeHubSetup('x.exe', '2.0.0', { run: () => ({ status: 0, stdout: 'hello' }) }), /did not answer with JSON/);
  assert.throws(() => probeHubSetup('x.exe', '2.0.0', { run: () => ({ ...goodProbe(), status: 3 }) }), /exit code 3/);
  assert.throws(() => probeHubSetup('x.exe', '2.0.0', { run: () => ({ error: new Error('ENOENT'), status: null, stdout: '' }) }), /did not start: ENOENT/);
});

test('the accepted hub is written; a file that fails the probe is removed', async () => {
  const { folder, fetchFn, wait } = world();
  const out = join(mkdtempSync(join(tmpdir(), 'movielist-hub-out-')), 'MovieListSetup.exe');
  const lock = await writeHubSetup(out, { folder, fetchFn, wait, run: () => goodProbe() });
  assert.equal(lock.version, '2.0.0');
  assert.ok(readFileSync(out).equals(setupBytes));

  const rejected = join(mkdtempSync(join(tmpdir(), 'movielist-hub-out-')), 'MovieListSetup.exe');
  await assert.rejects(() => writeHubSetup(rejected, { folder, fetchFn, wait, run: () => goodProbe('1.2.4') }), /is not accepted/);
  assert.equal(existsSync(rejected), false);
});
