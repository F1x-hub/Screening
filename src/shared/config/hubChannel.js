// The update channel of this build. The release workflow writes 'release' here
// in the archive it publishes (scripts/package-release.js with
// MOVIELIST_HUB_CHANNEL=release); in every other build the Extension Hub
// client only reads the hub's state and never updates, binds or confirms.
globalThis.MOVIELIST_HUB_CHANNEL = null;
