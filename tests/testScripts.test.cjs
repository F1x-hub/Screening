// Every check in tests/ is started by an npm script, or by a check that is: one that nothing starts goes stale unseen.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const scripts = Object.values(require('../package.json').scripts).join(' ');
const files = fs.readdirSync(__dirname).filter(name => /\.test\.[cm]?js$/.test(name));
const sources = files.map(name => fs.readFileSync(path.join(__dirname, name), 'utf8'));
const startedBy = (name, source) => new RegExp(`^(?:await )?(?:require|import)[ (]'\\./${name.replaceAll('.', '\\.')}'`, 'm').test(source);
const lost = files.filter(name => !scripts.includes(`tests/${name}`) && !sources.some(source => startedBy(name, source)));

assert.deepEqual(lost, [], 'add these to a test script of package.json');
console.log(`All ${files.length} checks of tests/ are started by an npm script`);
