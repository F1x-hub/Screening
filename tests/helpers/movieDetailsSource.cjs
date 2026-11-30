'use strict';
// One place where tests read the MovieDetailsManager source. The class is being split into
// several files (installers in the MetaRenderer.js / UserRatingsPanel.js style), so a test
// must not read src/pages/movie-details/movie-details.js by path or slice it between two
// neighbouring method names: it asks this helper for the whole source or for one method.
//
// When a method group moves out of movie-details.js, add its file to MANAGER_FILES (in the
// order movie-details.html loads them, installers before movie-details.js) and nothing in
// the tests changes.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const DIR = path.join(ROOT, 'src', 'pages', 'movie-details');

/** Files that make up MovieDetailsManager, relative to src/pages/movie-details. */
const MANAGER_FILES = Object.freeze([
    'RelatedTitles.js',
    'CreditsAndVideos.js',
    'SeasonsBrowser.js',
    'EpisodeNavigation.js',
    'WatchActions.js',
    'PlayerSources.js',
    'PlayerHost.js',
    'movie-details.js'
]);

const cache = new Map();
function read(file) {
    if (!cache.has(file)) cache.set(file, fs.readFileSync(path.join(DIR, file), 'utf8'));
    return cache.get(file);
}

/** [{ file, path, source }] in load order. */
function readMovieDetailsFiles() {
    return MANAGER_FILES.map(file => ({ file, path: path.join(DIR, file), source: read(file) }));
}

/** All manager files joined, for text checks (includes / match / doesNotMatch). */
function readMovieDetailsSource() {
    return readMovieDetailsFiles().map(item => item.source).join('\n');
}

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The full text of one class member, from its first line (with `async`, `static`, `get`
 * or `set`) to its closing brace, at class-member indentation (four spaces), wherever it lives now.
 * Throws when the member is missing or defined more than once.
 */
function getMovieDetailsMethod(name) {
    const head = new RegExp(`^( {4})((?:static\\s+)?(?:async\\s+)?(?:get\\s+|set\\s+)?\\*?\\s*${escape(name)}\\s*\\()`, 'm');
    const found = [];
    for (const { file, source } of readMovieDetailsFiles()) {
        const lines = source.split('\n');
        for (let i = 0; i < lines.length; i += 1) {
            const match = head.exec(lines[i]);
            if (!match || match.index !== 0) continue;
            const indent = match[1];
            let end = -1;
            for (let j = i; j < lines.length; j += 1) {
                if (lines[j].replace(/\r$/, '') === `${indent}}`) { end = j; break; }
            }
            if (end === -1) throw new Error(`movieDetailsSource: no closing brace for ${name} in ${file}`);
            found.push({ file, text: lines.slice(i, end + 1).join('\n').replace(/^[ \t]+/, '') });
        }
    }
    if (!found.length) throw new Error(`movieDetailsSource: method ${name} not found`);
    if (found.length > 1) throw new Error(`movieDetailsSource: method ${name} defined in ${found.map(f => f.file).join(', ')}`);
    return found[0].text;
}

/** Several methods, joined, ready for `class MovieDetailsManager { ... }` in a vm. */
function getMovieDetailsMethods(...names) {
    return names.flat().map(getMovieDetailsMethod).join('\n\n');
}

/** Which file currently holds a method (for messages and for the split's own checks). */
function findMovieDetailsMethodFile(name) {
    const head = new RegExp(`^ {4}(?:static\\s+)?(?:async\\s+)?(?:get\\s+|set\\s+)?${escape(name)}\\s*\\(`, 'm');
    const file = readMovieDetailsFiles().find(item => head.test(item.source));
    return file ? file.file : null;
}

module.exports = {
    MANAGER_FILES,
    MOVIE_DETAILS_DIR: DIR,
    readMovieDetailsFiles,
    readMovieDetailsSource,
    getMovieDetailsMethod,
    getMovieDetailsMethods,
    findMovieDetailsMethodFile
};
