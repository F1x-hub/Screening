'use strict';
// Shared image lightbox: every picture sits in one fixed stage; a click on the stage's
// halves pages and never closes, only the dimmed area outside it closes the viewer.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');

const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', pretendToBeVisual: true });
const { window } = dom;
window.eval(fs.readFileSync('src/shared/components/ImageLightbox.js', 'utf8'));
const { document } = window;
const ImageLightbox = window.ImageLightbox;

const urls = ['https://img.example/wide.jpg', 'https://img.example/portrait.jpg', 'https://img.example/small.jpg'];
ImageLightbox.show(urls, 0);

const overlay = document.getElementById('shared-image-lightbox-overlay');
const stage = document.getElementById('shared-image-lightbox-stage');
const img = document.getElementById('shared-image-lightbox-image');
assert.ok(stage, 'the stage exists');
assert.equal(img.parentElement, stage, 'the picture lives inside the stage');
assert.equal(stage.parentElement, overlay);
assert.match(stage.style.getPropertyValue('--image-lightbox-ambient'), /wide\.jpg/, 'the blurred backdrop follows the picture');

// A fixed 1000×562 stage, whatever the picture inside it.
stage.getBoundingClientRect = () => ({ left: 100, top: 50, width: 1000, height: 562, right: 1100, bottom: 612 });
const click = (target, clientX) => target.dispatchEvent(new window.MouseEvent('click', { bubbles: true, clientX, clientY: 300 }));

click(stage, 900);
assert.equal(ImageLightbox.currentIndex, 1, 'right half goes forward');
click(stage, 900);
click(stage, 900);
assert.equal(ImageLightbox.currentIndex, 0, 'quick clicks in one spot keep paging and wrap');
assert.ok(overlay.classList.contains('visible'), 'clicks on the stage never close the viewer');
click(stage, 200);
assert.equal(ImageLightbox.currentIndex, 2, 'left half goes back');
click(img, 900);
assert.equal(ImageLightbox.currentIndex, 0, 'a click on the picture itself counts as a stage click');
assert.ok(overlay.classList.contains('visible'));

click(overlay, 20);
assert.ok(!overlay.classList.contains('visible'), 'the dimmed area outside the stage closes');
assert.equal(overlay.inert, true);

// One picture: the stage neither pages nor closes.
ImageLightbox.show('https://img.example/single.jpg');
click(stage, 900);
assert.equal(ImageLightbox.currentIndex, 0);
assert.ok(overlay.classList.contains('visible'));

const css = fs.readFileSync('src/shared/styles/image-lightbox.css', 'utf8');
assert.match(css, /\.image-lightbox-stage\s*\{[^}]*aspect-ratio:\s*16 \/ 9/, 'the stage has one fixed proportion');
assert.match(css, /\.image-lightbox-image,\s*\.image-lightbox-crossfade\s*\{[^}]*object-fit:\s*contain[^}]*pointer-events:\s*none/, 'pictures are contained and let clicks reach the stage');

console.log('Image lightbox: fixed stage, half-click paging, outside-only close passed');
