const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
const firebaseAssetUrl = 'https://movielistdb-13208-updates.web.app/updates/latest/MovieList-extension-latest.zip';
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'dist', 'manifest.json'), 'utf8'));
const assetName = `MovieList-extension-${manifest.version}.zip`;
const githubAssetUrl = `https://github.com/F1x-hub/MovieListExtension/releases/download/v${manifest.version}/${assetName}`;
const assetPath = path.join(root, assetName);
const privateKey = process.env.UPDATE_SIGNING_PRIVATE_KEY;
const { readReleasePublicKey } = require('./release-key');
// Native protocol compatibility floor, not the current updater release. From
// 1.8.0 the extension speaks protocol v2 through the Extension Hub client, and
// MovieList's media player over v2 needs hub 2.1.0. Hubs below it update
// themselves first from the `updater` entry of components.json, which keeps the
// 1.1.4 floor. Change it only for a real protocol break, together with the
// extension entry of the component catalog (generate-component-metadata.js).
const MIN_UPDATER_VERSION = '2.1.0';

if (!privateKey) {
    throw new Error('UPDATE_SIGNING_PRIVATE_KEY is required to create a signed release.');
}
if (!fs.existsSync(assetPath)) throw new Error(`Release asset is missing: ${assetName}`);

// The key every installed hub pins for MovieList (scripts/release-keys/movielist-1.pem).
const normalizePem = (value) => value.replace(/\s+/g, '');
const releasePublicKey = readReleasePublicKey();
const derivedPublicKey = crypto.createPublicKey(privateKey)
    .export({ type: 'spki', format: 'pem' })
    .toString()
    .trim();
if (normalizePem(releasePublicKey) !== normalizePem(derivedPublicKey)) {
    throw new Error('UPDATE_SIGNING_PRIVATE_KEY does not match the release public key scripts/release-keys/movielist-1.pem.');
}

const asset = fs.readFileSync(assetPath);
const publicKeyHash = crypto.createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest();
let extensionId = '';
for (const value of publicKeyHash.subarray(0, 16)) {
    extensionId += String.fromCharCode(97 + (value >> 4));
    extensionId += String.fromCharCode(97 + (value & 0x0f));
}
const metadata = {
    schemaVersion: 1,
    extensionId,
    version: manifest.version,
    assetName,
    assetUrl: githubAssetUrl,
    // The updater tries these in order. GitHub serves the archive first; the
    // Firebase Hosting mirror is the fallback, so its transfer quota is spent
    // only when GitHub cannot deliver the file.
    assetUrls: [githubAssetUrl, firebaseAssetUrl],
    sha256: crypto.createHash('sha256').update(asset).digest('hex'),
    size: asset.length,
    minUpdaterVersion: MIN_UPDATER_VERSION,
    publishedAt: new Date().toISOString()
};
const metadataText = `${JSON.stringify(metadata, null, 2)}\n`;
const signer = crypto.createSign('RSA-SHA256');
signer.update(Buffer.from(metadataText, 'utf8'));
signer.end();
const signature = signer.sign({
    key: privateKey,
    padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
    saltLength: crypto.constants.RSA_PSS_SALTLEN_DIGEST
}).toString('base64');

fs.writeFileSync(path.join(root, 'update.json'), metadataText, 'utf8');
fs.writeFileSync(path.join(root, 'update.json.sig'), `${signature}\n`, 'utf8');
console.log(`Created signed metadata for v${manifest.version}`);
