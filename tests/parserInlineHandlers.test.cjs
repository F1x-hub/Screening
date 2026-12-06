const assert = require('node:assert/strict');
const { BaseParserService } = require('../src/shared/services/parsers/BaseParserService');

// Provider pages are full of onclick=/onerror= attributes. Chrome reports each one as a CSP
// violation while DOMParser reads the page, so parsers cut them first and nothing else.
const strip = BaseParserService.stripInlineHandlers;

assert.equal(strip('<a href="/film/1" onclick="go(1)">Фильм</a>'), '<a href="/film/1">Фильм</a>');
assert.equal(strip("<img src='p.jpg' onerror='this.src=\"x\"' alt='a'>"), "<img src='p.jpg' alt='a'>");
assert.equal(strip('<div ONMOUSEOVER=show() class=x>t</div>'), '<div class=x>t</div>');
assert.equal(strip('<button onclick="if (a > b) run()" type="button">B</button>'), '<button type="button">B</button>');
assert.equal(strip('<input onfocus="f()" disabled/>'), '<input disabled/>');
assert.equal(strip('<a\n  onclick="x()"\n  href="/y">y</a>'), '<a\n  href="/y">y</a>');

// Not handlers: data-on* attributes, handler-like text inside other values or between tags.
assert.equal(strip('<a data-onclick="1" href="/a">a</a>'), '<a data-onclick="1" href="/a">a</a>');
assert.equal(strip('<a title="see onclick=x" href="/a">a</a>'), '<a title="see onclick=x" href="/a">a</a>');
assert.equal(strip('<p>Write onclick="x" in text</p>'), '<p>Write onclick="x" in text</p>');
assert.equal(strip('<script>if (a<b) { el.onclick = f; }</script>'), '<script>if (a<b) { el.onclick = f; }</script>');
const script = '<script>if (a<b && c>d) cfg = { onclick: 1, token: "x" } onload = 2;</script>';
assert.equal(strip(`${script}<a onclick="x()" href="/">a</a>`), `${script}<a href="/">a</a>`);
assert.equal(strip('<style>a[onclick=x]>b{}</style><i onclick=y>i</i>'), '<style>a[onclick=x]>b{}</style><i>i</i>');

// Pages without handlers come back unchanged, non-strings pass through.
const plain = '<div class="shortstory"><a href="/17-film.html">Film</a></div>';
assert.equal(strip(plain), plain);
assert.equal(strip(null), null);

console.log('Parser inline handler stripping passed');
