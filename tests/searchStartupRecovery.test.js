const assert = require('assert');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'pages', 'search', 'search.js'),
    'utf8'
);

assert(source.includes('waitForFirebaseManager(timeoutMs = 3000)'),
    'Search initialization must bound Firebase manager readiness');
assert(source.includes("reject(new Error('Firebase Manager initialization timed out'))"),
    'A missing Firebase manager must fail visibly instead of leaving the loader pending');
assert(!/CollectionService|getBookmark/.test(source),
    'Search waits for no bookmarks and no collections: a card menu reads its own as it opens');
assert(!source.includes('loadMovieFromSource'),
    'Search must not render a film page of its own for a ?sourceUrl= link');
console.log('searchStartupRecovery.test.js: all tests passed');
