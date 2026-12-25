// The sign-in window of the full pages, drawn by the real component: a link for a new password, the
// address kept between the views, and errors that lead to their field and go once it is corrected.
const assert = require('node:assert/strict');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { installDialogs } = require('./helpers/dialog.cjs');
const { loadI18n } = require('./helpers/i18n.cjs');

const root = path.join(__dirname, '..');
const settled = () => new Promise(resolve => setTimeout(resolve));

(async () => {
    const { window } = new JSDOM('<!doctype html><body></body>', { url: 'https://extension.test/', pretendToBeVisual: true });
    installDialogs(window);
    const { document } = window;
    const i18n = await loadI18n('ru');
    Object.assign(globalThis, { window, document, i18n, chrome: { runtime: { getURL: address => address } } });
    window.i18n = i18n;
    globalThis.Utils = require(path.join(root, 'src/shared/utils/Utils.js'));

    let answer = async () => {};
    const asked = [];
    globalThis.firebaseManager = {
        getCurrentUser: () => null,
        sendPasswordResetEmail: address => { asked.push(address); return answer(); }
    };
    console.error = () => {};
    const { default: FullPageAuth } = await import('../src/shared/components/FullPageAuth.js');

    const $ = selector => document.querySelector(selector);
    const type = (selector, value) => {
        $(selector).value = value;
        $(selector).dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    const send = () => $('.full-page-auth-form').dispatchEvent(new window.Event('submit', { cancelable: true, bubbles: true }));
    const say = key => i18n.get(key);

    const auth = new FullPageAuth({ container: document.body, mode: 'modal' });
    assert.equal(document.activeElement, $('.full-page-auth-google-btn'), 'the focus starts in the form, not on the cross');

    // An error leads to its field and goes with the first correction.
    send();
    assert.equal(document.activeElement, $('#fpaLoginEmail'));
    assert.equal($('#fpaLoginEmailError').textContent, say('popup.auth.email_required'));
    type('#fpaLoginEmail', 'viewer@example');
    assert.equal($('#fpaLoginEmailError').textContent, '');
    assert.equal($('#fpaLoginEmail').getAttribute('aria-invalid'), 'false');
    type('#fpaLoginEmail', 'viewer@example.test');

    // «Забыли пароль?» comes after the password field for Tab and takes the address along.
    const forgot = $('#fpaForgotBtn');
    assert.equal(forgot.textContent, say('popup.auth.forgot_password'));
    assert.ok($('#fpaLoginPassword').compareDocumentPosition(forgot) & window.Node.DOCUMENT_POSITION_FOLLOWING);
    forgot.click();
    assert.equal($('.full-page-auth-subtitle').textContent, say('popup.password_reset.title'));
    assert.equal($('#fpaResetEmail').value, 'viewer@example.test');
    assert.equal(document.activeElement, $('#fpaResetEmail'));

    // A broken address is not sent.
    type('#fpaResetEmail', 'viewer@');
    send();
    assert.deepEqual(asked, []);
    assert.equal($('#fpaResetEmailError').textContent, say('popup.auth.email_invalid'));

    // No connection: the reason stands over the form, the button can be pressed again.
    let refuse;
    answer = () => new Promise((resolve, reject) => { refuse = reject; });
    type('#fpaResetEmail', ' viewer@example.test ');
    send();
    assert.deepEqual(asked, ['viewer@example.test']);
    assert.equal($('#fpaResetSubmitBtn').disabled, true);
    assert.match($('#fpaResetSubmitBtn').textContent, new RegExp(say('popup.password_reset.sending')));
    refuse(Object.assign(new Error('no network'), { code: 'auth/network-request-failed' }));
    await settled();
    assert.equal($('#fpaErrorBanner').textContent, say('popup.auth.network_error'));
    assert.equal($('#fpaResetSubmitBtn').disabled, false);
    assert.equal($('#fpaResetSubmitBtn').textContent, say('popup.password_reset.request'));
    answer = async () => { throw new Error('odd'); };
    send();
    await settled();
    assert.equal($('#fpaErrorBanner').textContent, say('popup.password_reset.error'));

    // Sent. An address nobody has gets the same words.
    for (const outcome of [async () => {}, async () => { throw Object.assign(new Error('nobody'), { code: 'auth/user-not-found' }); }]) {
        answer = outcome;
        send();
        await settled();
        assert.equal($('.full-page-auth-form'), null);
        assert.equal($('[role="status"]').textContent, say('popup.password_reset.success'));
        assert.equal(document.activeElement.textContent, say('popup.approval.back_to_login'));
        document.activeElement.click();
        assert.equal($('#fpaLoginEmail').value, 'viewer@example.test');
        assert.equal(document.activeElement, $('#fpaLoginPassword'), 'the password is what is left to fill in');
        $('#fpaForgotBtn').click();
    }

    // Left or closed while the letter is on its way: the answer changes nothing.
    let finish;
    answer = () => new Promise(resolve => { finish = resolve; });
    send();
    auth.switchView('register');
    assert.equal($('#fpaRegEmail').value, 'viewer@example.test');
    finish();
    await settled();
    assert.ok($('#fpaRegEmail'));
    auth.switchView('reset');
    send();
    auth.unmount();
    finish();
    await settled();
    assert.equal($('[role="status"]'), null);

    window.close();
    console.log('sign-in window tests passed');
})().catch(error => {
    console.log(error);
    process.exitCode = 1;
});
