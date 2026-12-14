// What MovieList still owns of the updater: the signed metadata it publishes
// and the way a release takes the hub. The hub itself lives in
// F1x-hub/ExtensionHub; its behaviour for MovieList (setup mode, apply,
// recovery, signature checks, native messaging registration) is pinned there by
// contracts/movielist-v1 and the hub's own tests, not by this repository.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n?/g, '\n');
const metadataScript = read('scripts/generate-update-metadata.js');
const componentScript = read('scripts/generate-component-metadata.js');
const keyScript = read('scripts/generate-update-signing-key.js');
const packageScript = read('scripts/package-release.js');
const setupModule = read('scripts/hub/setup.mjs');
const releaseWorkflow = read('.github/workflows/release.yml');
const { RELEASE_PUBLIC_KEY_PATH, readReleasePublicKey } = require('../scripts/release-key');

// Legacy metadata (update.json): the hub floor and download sources. From 1.8.0
// the extension speaks protocol v2 (the shared Extension Hub client), which
// hubs before 2.1.0 cannot serve for MovieList.
assert.match(metadataScript, /const MIN_UPDATER_VERSION = '2\.1\.0';/,
    'the release needs the hub that serves MovieList over protocol v2');
assert.match(metadataScript, /minUpdaterVersion: MIN_UPDATER_VERSION/);
assert.match(metadataScript, /firebaseAssetUrl/);
assert.match(metadataScript, /assetUrls: \[githubAssetUrl, firebaseAssetUrl\]/,
    'GitHub must be the first download source; the Firebase Hosting mirror is the fallback');
assert.match(metadataScript, /assetUrl: githubAssetUrl,/);
assert.match(metadataScript, /https:\/\/github\.com\/F1x-hub\/MovieListExtension\/releases\/download\/v\$\{manifest\.version\}\//);
assert.match(metadataScript, /https:\/\/movielistdb-13208-updates\.web\.app\/updates\/latest\/MovieList-extension-latest\.zip/);

// Component catalog (components.json): the floors, the feed address and the
// asset name installed hubs 1.x look for. The hub and the player keep the 1.1.4
// floor, so an old hub can still take the new hub through the catalog; only the
// extension entry needs hub 2.1.0.
assert.match(componentScript, /const COMPONENT_MIN_UPDATER_VERSION = '1\.1\.4';/,
    'the hub and player entries keep the protocol floor old hubs understand');
assert.match(componentScript, /const EXTENSION_MIN_UPDATER_VERSION = '2\.1\.0';/);
assert.match(componentScript, /extension: descriptor\(extensionFile, [^\n]*\{ minUpdaterVersion: EXTENSION_MIN_UPDATER_VERSION \}\)/);
assert.match(componentScript, /https:\/\/github\.com\/F1x-hub\/MovieListExtension\/releases\/latest\/download\/components\.json/);
assert.match(componentScript, /updater: descriptor\(updaterFile, 'MovieListSetup\.exe', updaterVersion, tag\)/,
    'the hub is published under the asset name hubs 1.x expect');
assert.match(componentScript, /const updaterVersion = lock\.version;/,
    'the updater version comes from the signed hub lock, not from a second constant');
assert.match(componentScript, /readVerifiedLock\(\)/);
assert.match(componentScript, /lock\.files\[HUB_ASSET\]\.sha256/,
    'the catalog must describe exactly the hub file named by the lock');

// The release key is a committed PEM, the one the hub pins for MovieList.
const releaseKey = readReleasePublicKey();
assert.strictEqual(path.relative(root, RELEASE_PUBLIC_KEY_PATH).replaceAll(path.sep, '/'), 'scripts/release-keys/movielist-1.pem');
const keyDetails = crypto.createPublicKey(releaseKey);
assert.strictEqual(keyDetails.asymmetricKeyType, 'rsa');
assert.strictEqual(keyDetails.asymmetricKeyDetails.modulusLength, 2048);
assert.strictEqual(
    crypto.createHash('sha256').update(keyDetails.export({ type: 'spki', format: 'der' })).digest('hex'),
    'b031b2a22ebf1f9392dc1330adc1499ac4fd661747de30b2b9de7e68c319f62c',
    'the release key must stay the key installed hubs pin as movielist-1'
);
for (const script of [metadataScript, componentScript]) {
    assert.match(script, /readReleasePublicKey\(\)/);
    assert.doesNotMatch(script, /Program\.cs|native-host/);
}
assert.match(keyScript, /Refusing to replace the existing release key/);
assert.match(keyScript, /flag: 'wx'/, 'a key file is created, never overwritten');
assert.doesNotMatch(keyScript, /Program\.cs|native-host/);

// Packaging takes the hub from its release; nothing is built here.
assert.doesNotMatch(packageScript, /dotnet|native-host/);
assert.match(packageScript, /run\(process\.execPath, \[path\.join\(__dirname, 'hub', 'setup\.mjs'\), '--out', setupPath\]\);/);
assert.match(packageScript, /const setupPath = path\.join\(root, 'MovieListSetup\.exe'\);/);
assert.match(setupModule, /https:\/\/github\.com\/F1x-hub\/ExtensionHub\/releases\/download\/v\$\{version\}\/\$\{HUB_ASSET\}/);
assert.match(setupModule, /productId: 'movielist', componentId: 'updater', componentProtocolVersion: 1/);
assert.doesNotMatch(setupModule, /--setup/, 'packaging must never open the hub window');
assert.doesNotMatch(releaseWorkflow, /dotnet|native-host|Updater\.Tests/);
assert.match(releaseWorkflow, /node scripts\/hub\/check\.mjs/, 'a release is not built with a stale hub lock');
assert.ok(
    releaseWorkflow.indexOf('node scripts/hub/check.mjs') < releaseWorkflow.indexOf('npm run package-release'),
    'the hub check must pass before anything is packaged'
);

console.log('updaterSetupContract.test.js passed');
