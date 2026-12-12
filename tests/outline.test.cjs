const assert = require('node:assert/strict');
const { outlineJs, outlineCss, filterOutline, formatOutline, outlineFile } = require('../scripts/outline.cjs');

const render = (entries, options = {}) => formatOutline(filterOutline(entries, { rules: true, ...options }), 5).join('\n');

const js = `import { a } from './a.js';
const LIMIT = 3;
export function load(id, options = {}) {
    const inner = () => {
        return id;
    };
    return inner();
}
class Page {
    static create() { return new Page(); }
    async render(movie) {
        this.root.addEventListener('click', () => {
            this.open(movie);
            this.track();
        });
    }
    get title() { return 'x'; }
}
(function () {
    function hidden() {
        return 1;
    }
    window.Api = {
        run(task) { return task; },
        nested: { deep() { return 2; } },
    };
})();
`;
const jsOutline = render(outlineJs(js), { min: 3 });
assert.match(jsOutline, /^ {2}3-8 {2}export function load\(id, options = \{\}\)$/m);
assert.match(jsOutline, /^ {2}4-6 {4}const inner\(\)$/m, 'a nested function is listed under its parent');
assert.match(jsOutline, /^ 9-18 {2}class Page$/m);
assert.match(jsOutline, /^ {3}10 {4}static create\(\)$/m, 'class members are listed whatever their length');
assert.match(jsOutline, /^11-16 {4}async render\(movie\)$/m);
assert.match(jsOutline, /^12-15 {6}this\.root\.addEventListener\('click'\)$/m);
assert.match(jsOutline, /^ {3}17 {4}get title\(\)$/m);
assert.match(jsOutline, /^19-27 {2}\(IIFE\)$/m, 'a wrapping IIFE is a container, not a dead end');
assert.match(jsOutline, /^20-22 {4}function hidden\(\)$/m);
assert.match(jsOutline, /^23-26 {4}window\.Api \{…\}$/m);
assert.doesNotMatch(jsOutline, /deep\(\)/, 'entries shorter than --min stay out');

const found = render(outlineJs(js), { grep: /deep|title/i });
assert.match(found, /class Page\n.*get title\(\)/, 'a match keeps its ancestors');
assert.match(found, /\(IIFE\)\n.*window\.Api \{…\}\n.*nested \{…\}\n.*deep\(\)/);
assert.doesNotMatch(found, /load|render|hidden/);

assert.doesNotThrow(() => outlineJs('var legacy = function () { with (a) { b(); } };'),
    'a classic script that is not valid as a module still parses');

const css = `/* ==========
   Tab System
   ========== */
.tab-buttons { display: flex; }
.tab-btn[data-x="}"] {
    color: red; /* a comment inside a rule is not a section */
}
/* Player */
@media (max-width: 600px) {
    .player { width: 100%; }
}
.player::after { content: "/* not a comment */"; }
`;
const sections = outlineCss(css);
assert.deepEqual(sections.map(section => [section.label, section.start, section.end, section.count]), [
    ['/* Tab System */', 1, 7, 2],
    ['/* Player */', 8, 12, 2],
]);
assert.equal(sections[0].children[1].label, '.tab-btn[data-x="}"]', 'a brace inside a string does not end the rule');
assert.deepEqual([sections[0].children[1].start, sections[0].children[1].end], [5, 7]);
assert.equal(sections[1].children[0].children[0].label, '.player', 'rules inside an at-rule are kept under it');
const collapsed = formatOutline(filterOutline(sections, { rules: false }), 5).join('\n');
assert.equal(collapsed, '  1-7  /* Tab System */  (2 rules)\n 8-12  /* Player */  (2 rules)');
assert.match(render(sections, { grep: /player::after/ }), /\/\* Player \*\/.*\n.*\.player::after$/);

const bare = outlineCss('.a { color: red; }\n.b { color: blue; }\n');
assert.deepEqual(bare.map(rule => rule.label), ['.a', '.b'], 'a stylesheet without banners lists its rules');

const real = outlineFile('src/pages/movie-details/movie-details.js', { grep: /class MovieDetailsManager/ });
assert.match(real, /^src\/pages\/movie-details\/movie-details\.js — \d+ lines\n\s*\d+-\d+ {2}class MovieDetailsManager/);

console.log('Outline: JavaScript members and nesting, CSS sections and rules, filters and a real file passed.');
