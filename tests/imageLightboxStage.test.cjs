'use strict';
// Shared image lightbox: every picture sits in one fixed stage; a click on the stage's
// halves pages and never closes, only the dimmed area outside it closes the viewer.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { installDialogs } = require('./helpers/dialog.cjs');

const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', pretendToBeVisual: true });
const { window } = dom;
installDialogs(window);
window.eval(fs.readFileSync('src/shared/components/ImageLightbox.js', 'utf8'));
const { document } = window;
const ImageLightbox = window.ImageLightbox;

const opener = document.body.appendChild(document.createElement('button'));
opener.focus();
const urls = ['https://img.example/wide.jpg', 'https://img.example/portrait.jpg', 'https://img.example/small.jpg'];
ImageLightbox.show(urls, 0);

const overlay = document.getElementById('shared-image-lightbox-overlay');
const stage = document.getElementById('shared-image-lightbox-stage');
const img = document.getElementById('shared-image-lightbox-image');
assert.ok(stage, 'the stage exists');
assert.equal(img.parentElement, stage, 'the picture lives inside the stage');
assert.equal(stage.parentElement, overlay);
assert.match(stage.style.getPropertyValue('--image-lightbox-ambient'), /wide\.jpg/, 'the blurred backdrop follows the picture');

// While TMDB is out of reach every picture and its backdrop come through the proxy.
window.Utils = { resolveTmdbImageUrl: url => `https://proxy.example/?path=${url}` };
ImageLightbox.show(urls, 1);
assert.equal(img.getAttribute('src'), `https://proxy.example/?path=${urls[1]}`);
assert.match(stage.style.getPropertyValue('--image-lightbox-ambient'), /proxy\.example/);
delete window.Utils;
ImageLightbox.show(urls, 0);

// A fixed 1000×562 stage, whatever the picture inside it.
stage.getBoundingClientRect = () => ({ left: 100, top: 50, width: 1000, height: 562, right: 1100, bottom: 612 });
const click = (target, clientX) => target.dispatchEvent(new window.MouseEvent('click', { bubbles: true, clientX, clientY: 300 }));

click(stage, 900);
assert.equal(ImageLightbox.currentIndex, 1, 'right half goes forward');
click(stage, 900);
click(stage, 900);
assert.equal(ImageLightbox.currentIndex, 0, 'quick clicks in one spot keep paging and wrap');
assert.ok(overlay.open, 'clicks on the stage never close the viewer');
click(stage, 200);
assert.equal(ImageLightbox.currentIndex, 2, 'left half goes back');
click(img, 900);
assert.equal(ImageLightbox.currentIndex, 0, 'a click on the picture itself counts as a stage click');
assert.ok(overlay.open);

const key = name => document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true }));
let behind = 0;
document.addEventListener('keydown', () => behind++);
key('ArrowLeft');
assert.equal(ImageLightbox.currentIndex, 2, 'the arrows page');
key('ArrowRight');
assert.equal(ImageLightbox.currentIndex, 0);
assert.equal(behind, 0, 'the page behind does not get the arrows of the viewer');

const press = target => target.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
press(stage);
click(overlay, 20);
assert.ok(overlay.open, 'a press that began on the picture does not close');
press(overlay);
assert.ok(!overlay.open, 'the dimmed area outside the stage closes');
assert.equal(document.activeElement, opener, 'the focus goes back to where the viewer was opened from');

ImageLightbox.show(urls, 1);
key('Escape');
assert.ok(!overlay.open, 'Escape closes');

// One picture: the stage neither pages nor closes.
ImageLightbox.show('https://img.example/single.jpg');
click(stage, 900);
assert.equal(ImageLightbox.currentIndex, 0);
assert.ok(overlay.open);
assert.ok(overlay.querySelector('.prev').hidden, 'one picture has nothing to page through');

const css = fs.readFileSync('src/shared/styles/image-lightbox.css', 'utf8');
assert.match(css, /\.image-lightbox-stage\s*\{[^}]*aspect-ratio:\s*16 \/ 9/, 'the stage has one fixed proportion');
assert.match(css, /\.image-lightbox-image,\s*\.image-lightbox-crossfade\s*\{[^}]*object-fit:\s*contain[^}]*pointer-events:\s*none/, 'pictures are contained and let clicks reach the stage');

console.log('Image lightbox: fixed stage, half-click paging, outside-only close, keys and the focus passed');
