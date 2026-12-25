/**
 * A long text (Utils.foldHtml) is cut after its first lines only when more than two of them would stay hidden,
 * opens and closes in its place, and is measured again when the window changes its width.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');

(async () => {
    const { locales } = await import(pathToFileURL(path.join(root, 'src/shared/i18n/locales.js')).href);
    const { window } = new JSDOM('<main></main>', { url: 'chrome-extension://test/page.html', runScripts: 'outside-only' });
    const { document } = window;
    window.i18n = { get: key => key.split('.').reduce((node, part) => node?.[part], locales.ru) ?? key };
    window.Icons = { CHEVRON_DOWN: '<svg></svg>' };
    window.chrome = { runtime: { getURL: file => `chrome-extension://test/${file}` } };
    // jsdom has no layout: a line is 20 px, the gap between two paragraphs 12, six lines are shown.
    let paragraphs = [];
    const rowsAbove = part => paragraphs.slice(0, [...part.parentNode.children].indexOf(part));
    const heightOf = list => list.reduce((sum, lines) => sum + lines * 20 + 12, 0);
    Object.defineProperties(window.HTMLElement.prototype, {
        scrollHeight: { get: () => heightOf(paragraphs) - 12 },
        offsetTop: { get() { return this.localName === 'p' ? 500 + heightOf(rowsAbove(this)) : 500; } },
        offsetHeight: { get() { return paragraphs[[...this.parentNode.children].indexOf(this)] * 20; } }
    });
    window.getComputedStyle = () => ({ lineHeight: '20px', getPropertyValue: () => '6' });
    window.eval(`${fs.readFileSync(path.join(root, 'src/shared/utils/Utils.js'), 'utf8')}\nwindow.Utils = Utils;`);

    const main = document.querySelector('main');
    const draw = (lines, isOpen) => {
        paragraphs = lines;
        main.innerHTML = window.Utils.foldHtml(lines.map(() => '<p>Текст</p>').join(''), isOpen);
        const fold = main.firstElementChild;
        const more = fold.querySelector('.fold__more');
        assert.equal(more.hidden, true, 'nothing is cut before the page is measured');
        window.Utils.fitFolds(main);
        assert.equal(fold.classList.contains('is-cut'), !more.hidden, 'the button is there exactly when the text is cut');
        return { fold, more, isCut: !more.hidden, height: fold.style.getPropertyValue('--fold-height') };
    };
    for (const lines of [[1], [6], [8], [4, 2], [2, 2, 3]]) assert.equal(draw(lines).isCut, false, `${lines} lines stay whole`);
    assert.partialDeepStrictEqual(draw([9]), { isCut: true, height: '120px' });
    assert.partialDeepStrictEqual(draw([5, 7]), { isCut: true, height: '132px' }, 'the sixth line is whole below the gap');
    assert.partialDeepStrictEqual(draw([6, 7]), { isCut: true, height: '120px' }, 'no gap is left under the last paragraph shown');
    assert.partialDeepStrictEqual(draw([1, 1, 1, 9]), { isCut: true, height: '156px' });

    const { fold, more } = draw([40]);
    let scrolledTo = null;
    fold.scrollIntoView = () => { scrolledTo = fold; };
    fold.getBoundingClientRect = () => ({ top: -300 });
    more.click();
    assert.equal(fold.classList.contains('is-open'), true);
    assert.equal(more.getAttribute('aria-expanded'), 'true');
    assert.equal(more.textContent, 'Свернуть');
    assert.equal(scrolledTo, null, 'opening moves nothing');
    more.click();
    assert.equal(fold.classList.contains('is-open'), false);
    assert.equal(more.getAttribute('aria-expanded'), 'false');
    assert.equal(more.textContent, 'Читать полностью');
    assert.equal(scrolledTo, fold, 'closed from its end, the text comes back into the window');

    paragraphs = [5];
    window.dispatchEvent(new window.Event('resize'));
    assert.equal(more.hidden, true, 'a wider window may show it whole');

    const open = draw([40], true).more;
    assert.equal(open.textContent, 'Свернуть');
    assert.equal(open.getAttribute('aria-expanded'), 'true', 'it can be drawn open');

    window.close();
    console.log('foldText: ok');
})().catch(error => { console.error(error); process.exitCode = 1; });
