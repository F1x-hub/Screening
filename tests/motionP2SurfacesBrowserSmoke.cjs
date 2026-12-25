const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { pageStyles, stylesheet } = require('./motionP0BrowserSmoke.cjs');
const { pageScript } = require('./helpers/i18n.cjs');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const artwork = color => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="120" height="180"><rect width="120" height="180" fill="${color}"/></svg>`);

async function main() {
    const browser = await chromium.launch({ headless: true });
    try {
        for (const theme of ['dark-theme', 'light-theme']) {
            for (const reducedMotion of ['no-preference', 'reduce']) {
                for (const width of [1280, 375]) {
                    const page = await browser.newPage({ viewport: { width, height: 800 } });
                    await page.emulateMedia({ reducedMotion });
                    const css = pageStyles('src/pages/profile/profile.html') + stylesheet('src/shared/styles/image-lightbox.css')
                        + stylesheet('src/shared/styles/GamesModal.css');
                    await page.setContent(`<html class="${theme}"><style>${css}</style><body><button id="trigger">Open</button><div id="profile" class="modal-overlay profile-modal-overlay" style="display: none"><div class="modal profile-modal"><button>Close</button></div></div><div id="games" class="games-modal-overlay"><div class="games-modal-container" tabindex="-1"><div id="gamesMenu"><button>Play</button></div><div id="gamesPlayView" hidden>Board</div></div></div></body></html>`);
                    await page.addScriptTag({ content: read('src/pages/profile/profile.js').replace(/^import .*;\r?\n/gm, '').split('let profilePageManager;')[0] + '\nwindow.ProfilePageManager = ProfilePageManager;' });
                    await page.evaluate(() => {
                        window.profileOwner = Object.create(ProfilePageManager.prototype);
                        profileOwner.modalReturnFocus = new Map();
                        document.querySelector('#trigger').focus();
                        profileOwner.showModal(document.querySelector('#profile'));
                    });
                    await page.waitForTimeout(40);
                    assert(await page.evaluate(() => document.querySelector('#profile').getAnimations({ subtree: true }).length > 0) === (reducedMotion !== 'reduce'), 'Profile entry');
                    await page.evaluate(() => profileOwner.hideModal(document.querySelector('#profile')));
                    assert(await page.evaluate(() => document.querySelector('#profile').hidden && document.querySelector('#profile').inert && document.activeElement.id === 'trigger'), 'Profile closes/focus restores synchronously');
                    await page.evaluate(() => profileOwner.showModal(document.querySelector('#profile')));
                    await page.waitForTimeout(220);
                    assert(await page.evaluate(() => !document.querySelector('#profile').hidden), 'Rapid reopen survives previous exit');
                    await page.evaluate(() => profileOwner.hideModal(document.querySelector('#profile')));

                    await page.addScriptTag({ content: read('src/shared/components/ImageLightbox.js') });
                    const images = ['red', 'green', 'blue'].map(artwork);
                    await page.evaluate(images => {
                        window.galleryUrls = images;
                        window.preloads = [];
                        window.Image = class {
                            constructor() { preloads.push(this); this.complete = Boolean(window.preloadCached); this.naturalWidth = 120; }
                            decode() { return Promise.reject(new Error('decode rejected')); }
                        };
                        ImageLightbox.show(images);
                    }, images);
                    await page.locator('#shared-image-lightbox-image').evaluate(img => img.decode().catch(() => {}));
                    await page.evaluate(() => { ImageLightbox.next(); ImageLightbox.next(); });
                    if (reducedMotion !== 'reduce') {
                        await page.evaluate(() => preloads[1].onload());
                        await page.waitForTimeout(25);
                        assert(await page.evaluate(() => ImageLightbox.imageAnimation !== null && document.querySelector('.image-lightbox-crossfade').getAttribute('aria-hidden') === 'true'), 'Image uses a decorative crossfade');
                        await page.evaluate(() => preloads[0].onload());
                    }
                    assert.equal(await page.locator('#shared-image-lightbox-image').getAttribute('src'), images[2], 'Late preload cannot overwrite next/prev selection');
                    await page.evaluate(() => { ImageLightbox.prev(); document.querySelector('.image-lightbox-close').click(); });
                    if (reducedMotion !== 'reduce') await page.evaluate(() => preloads.at(-1).onerror());
                    await page.waitForTimeout(20);
                    assert(await page.evaluate(() => !document.querySelector('.image-lightbox-overlay').open && ImageLightbox.previousImage === null), 'Close invalidates preload and visual copies');
                    await page.evaluate(() => ImageLightbox.show(galleryUrls));
                    await page.evaluate(() => ImageLightbox.next());
                    if (reducedMotion !== 'reduce') await page.evaluate(() => preloads.at(-1).onerror());
                    await page.waitForTimeout(15);
                    assert.equal(await page.locator('#shared-image-lightbox-image').getAttribute('src'), images[1], 'Error reaches selected terminal source');
                    await page.evaluate(() => { window.preloadCached = true; ImageLightbox.show(galleryUrls); ImageLightbox.next(); });
                    await page.waitForTimeout(15);
                    assert.equal(await page.locator('#shared-image-lightbox-image').getAttribute('src'), images[1], 'Cached preload completes without a new load event');
                    // A native modal: the rest of the page takes no focus while it is open.
                    await page.evaluate(() => document.querySelector('.image-lightbox-overlay').close());

                    await page.addScriptTag({ content: pageScript });
                    await page.addScriptTag({ content: read('src/shared/utils/Icons.js') });
                    await page.addScriptTag({ content: read('src/shared/utils/Utils.js') });
                    await page.addScriptTag({ content: read('src/shared/components/ReportDialog.js').replace(/^import .*$/m, '').replace('export function', 'function') });
                    await page.evaluate(() => {
                        window.reports = [];
                        window.firebaseManager = { addReport: async (...report) => { reports.push(report); } };
                        document.querySelector('#trigger').focus();
                        openReport();
                    });
                    const report = page.locator('.report-dialog');
                    assert(await report.locator('textarea').evaluate(node => node === document.activeElement), 'The report window is ready to write in');
                    assert(await report.evaluate(node => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth), 'The report window fits');
                    await report.locator('textarea').fill('The trailer does not open');
                    // A screen of noise weighs more than the server takes; the file brought after it wins.
                    await page.evaluate(async () => {
                        const screen = (width, height, noise) => {
                            const canvas = new OffscreenCanvas(width, height);
                            const context = canvas.getContext('2d');
                            const pixels = context.createImageData(width, height);
                            if (noise) for (let i = 0; i < pixels.data.length; i += 65536) crypto.getRandomValues(pixels.data.subarray(i, i + 65536));
                            context.putImageData(pixels, 0, 0);
                            return canvas.convertToBlob();
                        };
                        const drop = blob => {
                            const dataTransfer = new DataTransfer();
                            dataTransfer.items.add(new File([blob], 'screen.png', { type: blob.type }));
                            document.querySelector('.report-dialog').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
                        };
                        const [light, heavy] = [await screen(320, 180), await screen(1600, 1000, true)];
                        window.heavySize = heavy.size;
                        drop(light);
                        drop(heavy);
                    });
                    await page.waitForFunction(() => document.querySelector('.report-dialog img').naturalWidth === 1600);
                    assert(await report.evaluate(node => node.scrollWidth <= node.clientWidth), 'The report window fits with a picture');
                    await page.keyboard.press('Escape');
                    assert(await page.evaluate(() => document.activeElement.id === 'trigger'), 'Escape closes the report window and the focus goes back');
                    await page.evaluate(() => openReport());
                    await page.locator('.report-dialog[open] [type="submit"]').click();
                    await page.waitForFunction(() => reports.length === 1 && !document.querySelector('.report-dialog'));
                    assert(await page.evaluate(() => {
                        const [[text, picture]] = reports;
                        return text === 'The trailer does not open' && heavySize > 5 * 1024 * 1024 && picture.type === 'image/webp' && picture.size <= 5 * 1024 * 1024;
                    }), 'The draft survives a closed window, and a heavy picture is sent smaller');

                                        await page.addScriptTag({ content: read('src/shared/components/GamesModal.js').replace(/^import .*;\r?\n/gm, '').replace(/^export \{.*\};\r?\n/gm, '').replace('export class GamesModal', 'class GamesModal') + '\nwindow.GamesModal = GamesModal;' });
                    await page.evaluate(() => {
                        window.gamesOwner = Object.create(GamesModal.prototype);
                        Object.assign(gamesOwner, { overlay: document.querySelector('#games'), createDOM() {}, audio: { init() {} }, keyHandler() {}, keyUpHandler() {}, blurHandler() {}, visibilityHandler() {}, hideCloseConfirm() {}, game: null });
                        document.querySelector('#trigger').focus();
                        gamesOwner.open();
                        gamesOwner.close();
                    });
                    assert(await page.evaluate(() => gamesOwner.overlay.inert && document.activeElement.id === 'trigger'), 'Games semantic close/focus is immediate');
                    await page.evaluate(() => gamesOwner.open());
                    await page.waitForTimeout(220);
                    assert(await page.evaluate(() => gamesOwner.overlay.classList.contains('active')), 'Games rapid reopen');
                    assert.equal(await page.evaluate(() => gamesOwner.viewAnimation !== null), reducedMotion !== 'reduce', 'Game pane motion skips reduce');
                    assert(await page.evaluate(() => {
                        const exiting = document.createElement('div');
                        exiting.inert = true;
                        exiting.innerHTML = '<button id="exitingGameControl">Resume</button>';
                        gamesOwner.overlay.appendChild(exiting);
                        gamesOwner.isCloseConfirmOpen = () => false;
                        return !gamesOwner.getFocusableElements().includes(exiting.firstElementChild);
                    }), 'Custom game focus trap excludes an inert visual exit');

                    await page.close();
                }
            }
        }
        console.log('P2 surfaces Chromium smoke passed: themes, narrow/desktop, reduce, immediate close/reopen, stale image, report window, game chrome.');
    } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
