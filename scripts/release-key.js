const fs = require('node:fs');
const path = require('node:path');

// The public half of the key that signs update.json and components.json. The
// hub (F1x-hub/ExtensionHub) pins the same key as src/Hub/Keys/movielist-1.pem
// and accepts MovieList releases only with it, so this file never changes
// alone: a new key needs a hub release that trusts it first.
const RELEASE_PUBLIC_KEY_PATH = path.join(__dirname, 'release-keys', 'movielist-1.pem');

function readReleasePublicKey(file = RELEASE_PUBLIC_KEY_PATH) {
    if (!fs.existsSync(file)) throw new Error(`The release public key is missing: ${file}`);
    const key = fs.readFileSync(file, 'utf8').trim();
    if (!/^-----BEGIN PUBLIC KEY-----[\s\S]+-----END PUBLIC KEY-----$/.test(key)) {
        throw new Error(`The release public key is not a PEM public key: ${file}`);
    }
    return key;
}

module.exports = { RELEASE_PUBLIC_KEY_PATH, readReleasePublicKey };
