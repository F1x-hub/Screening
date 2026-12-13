const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { RELEASE_PUBLIC_KEY_PATH } = require('./release-key');

const root = path.join(__dirname, '..');
// Outside the repository: Chrome loads the unpacked extension from its root, so a key
// there would ship inside the extension.
const privatePath = path.join(root, '..', 'MovieListExstension-secrets', 'update-signing-private.pem');

// Installed hubs trust exactly one MovieList release key (movielist-1, pinned in
// F1x-hub/ExtensionHub as src/Hub/Keys/movielist-1.pem). A fresh key pair here
// would sign releases that no installed hub accepts, so an existing key is
// never replaced: rotation starts with a hub release that trusts the new key.
for (const existing of [RELEASE_PUBLIC_KEY_PATH, privatePath]) {
    if (fs.existsSync(existing)) {
        throw new Error(`Refusing to replace the existing release key: ${existing} already exists. `
            + 'Rotating it needs a hub release that trusts the new key first.');
    }
}

const keyPair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicKey = keyPair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const privateKey = keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

fs.mkdirSync(path.dirname(RELEASE_PUBLIC_KEY_PATH), { recursive: true });
fs.mkdirSync(path.dirname(privatePath), { recursive: true });
// 'wx' fails instead of overwriting if a file appeared after the check above.
fs.writeFileSync(RELEASE_PUBLIC_KEY_PATH, publicKey, { encoding: 'utf8', flag: 'wx' });
fs.writeFileSync(privatePath, privateKey, { encoding: 'utf8', mode: 0o600, flag: 'wx' });

const fingerprint = crypto.createHash('sha256').update(publicKey).digest('hex');
console.log(`Wrote the release public key to ${RELEASE_PUBLIC_KEY_PATH}. Fingerprint: ${fingerprint}`);
console.log(`Store the contents of ${privatePath} as the GitHub Actions secret UPDATE_SIGNING_PRIVATE_KEY.`);
console.log('The hub must pin the same public key (src/Hub/Keys in F1x-hub/ExtensionHub) before a release is signed with it.');
