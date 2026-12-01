'use strict';
// Alloha's CDN refuses Chrome 158's reduced User-Agent; the background sends the full version
// to the CDN only (src/background/providerUserAgent.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fullVersionUserAgent, buildRule, installProviderUserAgentRule, PLAYER_DOMAINS, RULE_ID } = require('../src/background/providerUserAgent.js');

const REDUCED = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
const BRANDS = [
    { brand: 'Chromium', version: '158.0.8127.38' },
    { brand: 'Not.A/Brand', version: '24.0.0.0' },
    { brand: 'Google Chrome', version: '158.0.8127.38' }
];

test('the reduced Chrome version becomes the full one, the rest of the string stays', () => {
    assert.equal(fullVersionUserAgent(REDUCED, BRANDS), REDUCED.replace('158.0.0.0', '158.0.8127.38'));
});

test('nothing changes without a reduced version or a matching full one', () => {
    assert.equal(fullVersionUserAgent(REDUCED.replace('158.0.0.0', '158.0.8127.38'), BRANDS), null);
    assert.equal(fullVersionUserAgent(REDUCED, [{ brand: 'Google Chrome', version: '157.0.7000.1' }]), null, 'another major is not this browser');
    assert.equal(fullVersionUserAgent(REDUCED, [{ brand: 'Google Chrome', version: '158.0.0.0' }]), null);
    assert.equal(fullVersionUserAgent(REDUCED, null), null);
    assert.equal(fullVersionUserAgent('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', BRANDS), null);
});

test('the rule reaches the CDN of Allplay frames, never the player server itself', () => {
    const rule = buildRule('UA');
    assert.equal(rule.id, RULE_ID);
    assert.deepEqual(rule.action.requestHeaders, [{ header: 'user-agent', operation: 'set', value: 'UA' }]);
    assert.deepEqual(rule.condition.initiatorDomains, PLAYER_DOMAINS);
    // `/bnsi/movies` answers 404 when the User-Agent differs from the page's.
    assert.deepEqual(rule.condition.excludedRequestDomains, PLAYER_DOMAINS);
    assert.ok(!rule.condition.resourceTypes.includes('sub_frame') && !rule.condition.resourceTypes.includes('main_frame'));
});

test('install sets the session rule, or clears it when the browser sends its full version', async () => {
    const calls = [];
    const chromeApi = { declarativeNetRequest: { updateSessionRules: async options => { calls.push(options); } } };
    const nav = userAgent => ({ userAgent, userAgentData: { getHighEntropyValues: async () => ({ fullVersionList: BRANDS }) } });
    assert.equal(await installProviderUserAgentRule(chromeApi, nav(REDUCED)), true);
    assert.equal(calls[0].addRules[0].action.requestHeaders[0].value, REDUCED.replace('158.0.0.0', '158.0.8127.38'));
    assert.deepEqual(calls[0].removeRuleIds, [RULE_ID]);
    assert.equal(await installProviderUserAgentRule(chromeApi, nav(REDUCED.replace('158.0.0.0', '158.0.8127.38'))), false);
    assert.deepEqual(calls[1].addRules, []);
});

test('the extension may change headers on the CDN hosts the rule is for', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
    for (const host of ['userplay.live', 'play-revers.live', 'reserve-stream.com']) {
        assert.ok(manifest.host_permissions.includes(`https://*.${host}/*`), `${host} needs a host permission for modifyHeaders`);
    }
    const background = fs.readFileSync(path.join(__dirname, '..', 'src', 'background', 'background.js'), 'utf8');
    assert.match(background, /importScripts\('providerUserAgent\.js'\)/);
    assert.match(background, /installProviderUserAgentRule\(\)/);
});
