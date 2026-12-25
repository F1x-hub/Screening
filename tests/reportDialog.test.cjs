// «Сообщить об ошибке» (ReportDialog.js): what is written is not lost by a closed window or a message that did not
// arrive, a picture comes from a file, the clipboard or a drag, and a second press sends nothing.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { installDialogs } = require('./helpers/dialog.cjs');
const { pageScript } = require('./helpers/i18n.cjs');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const review = { targetType: 'rating-review', targetRatingId: 'r-1', targetMovieId: 301, targetAuthorId: 'u-2' };
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

const opened = [];

function open(locale = 'ru') {
    const { window } = new JSDOM('<!DOCTYPE html><body><button id="menu">Меню</button></body>', {
        url: 'https://extension.test/src/pages/movie-details/movie-details.html?movieId=301',
        runScripts: 'outside-only', pretendToBeVisual: true
    });
    const { document } = window;
    opened.push(window);
    installDialogs(window);
    window.matchMedia = () => ({ matches: true });
    window.URL.createObjectURL = file => `blob:${file.name}`;
    window.URL.revokeObjectURL = () => {};
    // The browser's part: only a real picture opens, and a canvas saves it anew.
    window.createImageBitmap = async file => {
        if (file.isBroken) throw new Error('The source image could not be decoded.');
        return { width: 3840, height: 2160 };
    };
    window.OffscreenCanvas = class {
        constructor(width, height) { Object.assign(this, { width, height }); }
        getContext() { return { drawImage() {} }; }
        async convertToBlob({ type }) { return new window.Blob([`${this.width}x${this.height}`], { type }); }
    };
    const sent = [];
    window.firebaseManager = {
        addReport: (...args) => new Promise((resolve, reject) => { sent.push({ args, resolve, reject }); })
    };
    window.eval(pageScript);
    window.i18n.currentLocale = locale;
    window.eval(`${read('src/shared/utils/Icons.js')}\nwindow.Icons = Icons;`);
    window.eval(`${read('src/shared/utils/Utils.js')}\nwindow.Utils = Utils;`);
    window.eval(`(() => {${read('src/shared/components/ReportDialog.js').replace(/^import .*$/m, '').replace('export function', 'function')}
        window.openReport = openReport;\n})();`);

    const find = selector => document.querySelector(`.report-dialog:not([hidden]) ${selector}`);
    return {
        window, document, sent, find,
        openReport: about => window.openReport(about),
        type: text => {
            find('textarea').value = text;
            find('textarea').dispatchEvent(new window.Event('input', { bubbles: true }));
        },
        send: () => find('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })),
        file: (name, type = 'image/png', size = 1000, rest = {}) => Object.assign(new window.File([new Uint8Array(size)], name, { type }), rest),
        /** An event that carries files: `paste` in clipboardData, `drop` in dataTransfer. */
        bring: (kind, files, types = ['Files']) => {
            const event = new window.Event(kind, { bubbles: true, cancelable: true });
            event[kind === 'paste' ? 'clipboardData' : 'dataTransfer'] = { files, types };
            find('textarea').dispatchEvent(event);
            return event;
        },
        toasts: () => [...document.querySelectorAll('.utils-toast')].map(toast => toast.textContent)
    };
}

async function run() {
    // The window: the field is ready to write in, and there is nothing to send yet.
    {
        const { document, find, openReport, type } = open();
        document.getElementById('menu').focus();
        openReport();
        openReport();
        assert.equal(document.querySelectorAll('.report-dialog').length, 1, 'two presses open one window');
        assert.equal(find('.modal-title').textContent, 'Сообщить об ошибке');
        assert.equal(document.activeElement, find('textarea'));
        assert.equal(find('[type="submit"]').disabled, true);
        type('   ');
        assert.equal(find('[type="submit"]').disabled, true, 'spaces are no message');
        type('Не открывается трейлер');
        assert.equal(find('[type="submit"]').disabled, false);
        assert.equal(find('.form-group .form-hint').hidden, true, 'the length is told only near its limit');
        type('а'.repeat(4600));
        assert.equal(find('.form-group .form-hint').textContent, '4600 / 5000');
        assert.equal(find('.form-group .form-hint').hidden, false);

        // Closed and opened again: the text is there. A review has a text of its own.
        type('Не открывается трейлер');
        find('.modal-close').click();
        await settle();
        assert.equal(document.querySelector('.report-dialog'), null);
        assert.equal(document.activeElement.id, 'menu', 'the focus goes back');
        openReport(review);
        assert.equal(find('.modal-title').textContent, 'Пожаловаться на рецензию');
        assert.equal(find('textarea').value, '');
        find('.modal-footer [data-close]').click();
        await settle();
        openReport();
        assert.equal(find('textarea').value, 'Не открывается трейлер');
        assert.equal(find('[type="submit"]').disabled, false);
    }

    // It arrived: the window closes, the next one is empty. One press sends one message.
    {
        const { document, find, openReport, type, send, sent, toasts } = open();
        openReport(review);
        type(' Спойлер без пометки ');
        send();
        send();
        assert.equal(sent.length, 1);
        assert.deepEqual(JSON.parse(JSON.stringify(sent[0].args)), ['Спойлер без пометки', null,
            'https://extension.test/src/pages/movie-details/movie-details.html?movieId=301', review]);
        assert.ok(find('[type="submit"]').classList.contains('btn--pending'));
        assert.equal(find('textarea').readOnly, true, 'what is on its way does not change');
        sent[0].resolve({});
        await settle();
        assert.equal(document.querySelector('.report-dialog'), null);
        assert.deepEqual(toasts(), ['Сообщение отправлено. Спасибо!']);
        openReport(review);
        assert.equal(find('textarea').value, '');
    }

    // It did not arrive: the window says so and keeps everything for the next press.
    {
        const { document, find, openReport, type, send, sent, toasts } = open();
        openReport();
        type('Пустая страница');
        send();
        sent[0].reject(new Error('unavailable'));
        await settle();
        assert.match(find('.form-error').textContent, /^Не удалось отправить/);
        assert.equal(find('textarea').value, 'Пустая страница');
        assert.equal(find('textarea').readOnly, false);
        assert.equal(find('[type="submit"]').disabled, false);
        send();
        assert.equal(sent.length, 2);
        assert.equal(find('.form-error').hidden, true);

        // The window was closed meanwhile: a toast says it and leads back to the text.
        find('.modal-close').click();
        await settle();
        sent[1].reject(new Error('unavailable'));
        await settle();
        assert.match(toasts()[0], /^Не удалось отправить/);
        document.querySelector('.utils-toast__action').click();
        assert.equal(find('textarea').value, 'Пустая страница');
    }

    // No answer at all: after half a minute that is a failure too.
    {
        const { window, find, openReport, type, send } = open();
        const later = window.setTimeout;
        const waits = [];
        window.setTimeout = (run, ms) => (ms === 30000 ? waits.push(run) : later.call(window, run, ms));
        openReport();
        type('Пустая страница');
        send();
        assert.equal(waits.length, 1);
        waits[0]();
        await settle();
        assert.match(find('.form-error').textContent, /^Не удалось отправить/);
    }

    // The picture: a dropped one is enough to send, the later of two stays, and it can go away.
    {
        const { document, find, openReport, bring, file, send, sent } = open();
        openReport();
        assert.equal(find('[data-pick]').textContent, 'Прикрепить снимок экрана');
        assert.equal(bring('drop', [file('first.png')]).defaultPrevented, true, 'the tab does not open the file instead');
        bring('drop', [file('second.png')]);
        await settle();
        assert.equal(find('img').src, 'blob:second.png');
        assert.equal(find('img').hidden, false);
        assert.equal(find('[data-pick]').textContent, 'Заменить снимок');
        assert.equal(find('[type="submit"]').disabled, false);

        find('[data-remove]').click();
        assert.equal(find('img').hidden, true);
        assert.equal(document.activeElement, find('[data-pick]'), 'the pressed button is gone, the focus is beside it');
        assert.equal(find('[type="submit"]').disabled, true);

        // No picture inside: the one that was there stays.
        bring('paste', [file('screen.png')]);
        await settle();
        bring('drop', [file('notes.txt', 'text/plain', 10, { isBroken: true })]);
        await settle();
        assert.match(find('.form-error').textContent, /^Этот файл не открывается как картинка/);
        assert.equal(find('img').src, 'blob:screen.png');

        // The server takes 5 MB: a heavier screen is saved smaller, and so is a type it does not know.
        bring('paste', [file('4k.png', 'image/png', 6 * 1024 * 1024)]);
        await settle();
        assert.equal(find('.form-error').hidden, true);
        send();
        assert.equal(sent[0].args[1].type, 'image/webp');
        assert.equal(sent[0].args[1].size, '2560x1440'.length);

        // Copied text with a picture of itself is text.
        assert.equal(bring('paste', [file('cells.png')], ['text/plain', 'text/html', 'Files']).defaultPrevented, false);
        assert.equal(bring('dragover', [], ['text/plain']).defaultPrevented, false);
    }

    // English.
    {
        const { find, openReport } = open('en');
        openReport();
        assert.equal(find('.modal-title').textContent, 'Report a problem');
        assert.equal(find('[type="submit"]').textContent, 'Send');
    }

    // Their half-minute timers would keep the process waiting.
    opened.forEach(window => window.close());
    console.log('Report dialog tests passed');
}

run().catch(error => {
    console.error(error);
    process.exit(1);
});
