// The signed component catalog (components.json) a release publishes. Since
// 1.8.0 the extension no longer reads it: Extension Hub reads it for the hub
// itself and for the media player, and the Extension Hub client only reports
// what the hub says (tests/hubUpdates.test.cjs, tests/hubUpdateView.test.mjs).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { buildCatalog, signCatalog, verifyCatalog } = require('../scripts/generate-component-metadata.js');

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'movielist-catalog-'));
try {
    const extensionFile = path.join(fixture, 'extension.zip'), updaterFile = path.join(fixture, 'updater.exe'), suiteFile = path.join(fixture, 'suite.exe');
    fs.writeFileSync(extensionFile, 'fixture-extension'); fs.writeFileSync(updaterFile, 'fixture-updater'); fs.writeFileSync(suiteFile, 'fixture-suite');
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    const inputs = { extensionFile, extensionVersion: '1.8.0', updaterFile, updaterVersion: '2.1.0', tag: 'v1.8.0' };
    const first = buildCatalog({ ...inputs, suiteFile, suiteVersion: '0.1.0', suiteApiMajor: 1, suiteBuildId: 'fixture' });
    assert.equal(first.components.extension.minUpdaterVersion, '2.1.0', 'the extension entry needs the hub that serves MovieList over protocol v2');
    assert.equal(first.components.updater.minUpdaterVersion, undefined, 'any hub may take the new hub');
    assert.equal(first.components.mediaPlayerSuite.minUpdaterVersion, '1.1.4');
    const newerHost = buildCatalog({ ...inputs, updaterVersion: '2.1.1', suiteFile, suiteVersion: '0.2.0', suiteApiMajor: 1 });
    assert.equal(newerHost.components.mediaPlayerSuite.minUpdaterVersion, '1.1.4', 'compatibility floor must remain independent of the updater release version');
    const signed = signCatalog(first, privateKey, publicKey);
    assert.deepEqual(verifyCatalog(signed.text, signed.signature, publicKey), first);
    const next = buildCatalog({ ...inputs, extensionVersion: '1.8.1', tag: 'v1.8.1', previous: first });
    assert.deepEqual(next.components.mediaPlayerSuite, first.components.mediaPlayerSuite, 'extension-only releases must retain the immutable existing Suite URL/hash/version');
    assert.equal(buildCatalog(inputs).components.mediaPlayerSuite, undefined, 'missing explicit Suite artifact must never create a fake descriptor');
    assert.throws(() => buildCatalog({ ...inputs, suiteVersion: '0.1.0' }));
    assert.throws(() => buildCatalog({ ...inputs, updaterVersion: '2.0.9', previous: first }), /downgrade/);
    assert.throws(() => verifyCatalog(signed.text.replace('fixture', 'tampered'), signed.signature, publicKey), /signature/);
    const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
    assert.throws(() => signCatalog(first, other, publicKey), /match/);
    fs.writeFileSync(suiteFile, 'different-suite');
    assert.throws(() => buildCatalog({ ...inputs, suiteFile, suiteVersion: '0.1.0', suiteApiMajor: 1, previous: first }), /different bytes/);
} finally {
    fs.rmSync(fixture, { recursive: true, force: true });
}
console.log('componentUpdates.test.cjs passed: catalog floors, signature, immutable Suite descriptor and downgrade refusal.');
