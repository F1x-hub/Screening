const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const dist = path.join(root, 'dist');
const manifestPath = path.join(dist, 'manifest.json');
require('./validate-whats-new.cjs').validateCurrent();

function fail(message) {
    console.error(`[release] ${message}`);
    process.exit(1);
}

function run(command, args) {
    const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', shell: false });
    if (result.status !== 0) fail(`${command} failed with exit code ${result.status}`);
}

function validateArchive(archivePath) {
    const result = spawnSync('tar', ['-t', '-f', archivePath], {
        cwd: root,
        encoding: 'utf8',
        shell: false
    });
    if (result.status !== 0) fail('Could not inspect the extension archive after creation.');

    const entries = String(result.stdout || '')
        .split(/\r?\n/)
        .map(entry => entry.trim())
        .filter(Boolean);
    if (!entries.includes('manifest.json')) {
        fail('The extension archive does not contain a root manifest.json.');
    }
    if (entries.some(entry => entry.startsWith('./'))) {
        fail('The extension archive contains ./-prefixed paths that Windows Explorer cannot display reliably.');
    }
}

if (process.platform === 'win32') {
    run('cmd.exe', ['/d', '/c', 'npm', 'run', 'build']);
} else {
    run('npm', ['run', 'build']);
}

if (!fs.existsSync(manifestPath)) fail('dist/manifest.json is missing after build.');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
if (!/^\d+(?:\.\d+){2,3}$/.test(manifest.version)) fail('manifest version must contain three or four numeric components.');
const releaseRef = process.env.GITHUB_REF_NAME || '';
if (releaseRef && /^v\d+(?:\.\d+){2,3}$/.test(releaseRef) && releaseRef.slice(1) !== manifest.version) {
    fail(`tag ${releaseRef} does not match manifest version ${manifest.version}.`);
}

// The local TMDB file is intentionally copied for development by the existing
// build, but it must never enter a public release archive.
const localTmdbConfig = path.join(dist, 'src', 'shared', 'config', 'tmdb.config.js');
if (fs.existsSync(localTmdbConfig)) fs.rmSync(localTmdbConfig, { force: true });
const localTmdbSourceMap = `${localTmdbConfig}.map`;
if (fs.existsSync(localTmdbSourceMap)) fs.rmSync(localTmdbSourceMap, { force: true });

// Source maps help debug a local build. The public archive ships without them
// and without the comments that point at them, so every install and update
// downloads less.
const strippedMaps = require('./strip-source-maps.cjs').stripSourceMaps(dist);
console.log(`[release] Removed ${strippedMaps.maps} source maps (${(strippedMaps.bytes / 1048576).toFixed(2)} MB) from the archive.`);

// The Extension Hub client updates only a build of the release channel. The
// release workflow sets MOVIELIST_HUB_CHANNEL=release; a local package stays a
// build that only reads the hub's state, and a tag is never built without it.
const hubChannel = process.env.MOVIELIST_HUB_CHANNEL || '';
if (hubChannel && hubChannel !== 'release') fail(`unknown MOVIELIST_HUB_CHANNEL "${hubChannel}".`);
if (/^v\d+(?:\.\d+){2,3}$/.test(releaseRef) && hubChannel !== 'release') fail('a tag release must be built with MOVIELIST_HUB_CHANNEL=release.');
const channelPath = path.join(dist, 'src', 'shared', 'config', 'hubChannel.js');
if (!fs.existsSync(channelPath)) fail('dist/src/shared/config/hubChannel.js is missing after build.');
if (hubChannel === 'release') {
    fs.writeFileSync(channelPath, "globalThis.MOVIELIST_HUB_CHANNEL = 'release';\n", 'utf8');
    console.log('[release] Extension Hub channel: release.');
}
// The client ships as the hub release made it: the archive can be checked
// against the hashes in hub/hub.lock.json.
const clientShipped = path.join(dist, 'hub', 'hub-client.js');
if (!fs.existsSync(clientShipped) || !fs.readFileSync(clientShipped).equals(fs.readFileSync(path.join(root, 'hub', 'hub-client.js')))) {
    fail('dist/hub/hub-client.js must be hub/hub-client.js byte for byte.');
}

const forbiddenNames = ['serviceAccountKey.json', 'tmdb.config.js', '.env', '.firebase'];
const files = [];
function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const fullPath = path.join(directory, entry.name);
        if (entry.isDirectory()) walk(fullPath);
        else files.push(path.relative(dist, fullPath).replaceAll(path.sep, '/'));
    }
}
walk(dist);
const forbidden = files.filter(file => forbiddenNames.some(name => file.includes(name)));
if (forbidden.length > 0) fail(`forbidden files found in dist: ${forbidden.join(', ')}`);
if (files.some(file => file.endsWith('.map'))) fail('source maps remain in dist after stripping.');

const assetName = `MovieList-extension-${manifest.version}.zip`;
const assetPath = path.join(root, assetName);
if (fs.existsSync(assetPath)) fs.rmSync(assetPath, { force: true });

const archiveEntries = fs.readdirSync(dist);
if (archiveEntries.length === 0) fail('dist is empty; refusing to publish an empty extension archive.');

// Windows ships bsdtar. Pass real top-level entries instead of `.` so the ZIP
// contains normal paths (`manifest.json`, `src/...`) that Explorer can display.
run('tar', ['-a', '-c', '-f', assetPath, '-C', dist, ...archiveEntries]);
validateArchive(assetPath);

// The updater is not built here. MovieListSetup.exe is ExtensionHubSetup.exe of
// the hub version in hub/hub.lock.json, downloaded from that hub release and
// accepted only with the hash from the signed lock, the signed hub feed of that
// release and a matching component probe (scripts/hub/setup.mjs). The asset
// keeps the name installed hubs 1.x look for in components.json.
const setupPath = path.join(root, 'MovieListSetup.exe');
if (fs.existsSync(setupPath)) fs.rmSync(setupPath, { force: true });
run(process.execPath, [path.join(__dirname, 'hub', 'setup.mjs'), '--out', setupPath]);
if (!fs.existsSync(setupPath)) fail('MovieListSetup.exe is missing after the hub download.');

// A Suite release is explicit. Extension-only builds neither fabricate a Suite
// version nor upload a stale setup left over from an earlier local package.
const suiteAsset = process.env.MEDIAPLAYER_SUITE_ASSET;
const suiteVersion = process.env.MEDIAPLAYER_SUITE_VERSION;
if (Boolean(suiteAsset) !== Boolean(suiteVersion)) fail('MEDIAPLAYER_SUITE_ASSET and MEDIAPLAYER_SUITE_VERSION must be supplied together.');
if (suiteAsset) {
    if (!/^\d+(?:\.\d+){2,3}$/.test(suiteVersion) || !fs.existsSync(suiteAsset)) fail('The explicit Suite asset/version is invalid.');
    if (Number(process.env.MEDIAPLAYER_SUITE_API_MAJOR) !== 1) fail('MEDIAPLAYER_SUITE_API_MAJOR=1 is required for Suite packaging.');
    const destination = path.join(root, 'MediaPlayerSuiteSetup.exe');
    if (path.resolve(suiteAsset) !== destination) fs.copyFileSync(suiteAsset, destination);
}

const digest = crypto.createHash('sha256').update(fs.readFileSync(assetPath)).digest('hex');
const size = fs.statSync(assetPath).size;
console.log(JSON.stringify({ version: manifest.version, assetName, assetPath, sha256: digest, size }, null, 2));
