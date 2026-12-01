'use strict';
// Alloha's CDN refuses Chrome 158's reduced User-Agent on some edges and non-zero full
// build numbers on others; the background sends standard reduced Chrome/157.0.0.0 to
// Allplay CDNs only while on Chrome 158 (src/background/providerUserAgent.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
    compatibleCdnUserAgent, buildRule, installProviderUserAgentRule, PLAYER_DOMAINS, RULE_ID
} = require('../src/background/providerUserAgent.js');

const REDUCED_158 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
const REDUCED_157 = REDUCED_158.replace('158.0.0.0', '157.0.0.0');
const REDUCED_159 = REDUCED_158.replace('158.0.0.0', '159.0.0.0');

test('Chrome 158 reduced User-Agent becomes standard reduced Chrome 157, the rest stays', () => {
    assert.equal(compatibleCdnUserAgent(REDUCED_158), REDUCED_157);
});

test('other Chrome majors, full versions and other browsers stay untouched', () => {
    assert.equal(compatibleCdnUserAgent(REDUCED_157), null);
    assert.equal(compatibleCdnUserAgent(REDUCED_159), null, 'Chrome 159 must never be downgraded to blocked 158');
    assert.equal(compatibleCdnUserAgent(REDUCED_158.replace('158.0.0.0', '158.0.8127.38')), null);
    assert.equal(compatibleCdnUserAgent('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0'), null);
    assert.equal(compatibleCdnUserAgent(''), null);
});

test('the rule reaches all CDN hosts of Allplay frames, never the player server itself', () => {
    const rule = buildRule('UA');
    assert.equal(rule.id, RULE_ID);
    assert.deepEqual(rule.action.requestHeaders, [{ header: 'user-agent', operation: 'set', value: 'UA' }]);
    assert.deepEqual(rule.condition.initiatorDomains, PLAYER_DOMAINS);
    // `/bnsi/movies` answers 404 when the User-Agent differs from the page's.
    assert.deepEqual(rule.condition.excludedRequestDomains, PLAYER_DOMAINS);
    assert.ok(!rule.condition.resourceTypes.includes('sub_frame') && !rule.condition.resourceTypes.includes('main_frame'));
});

test('install sets the session rule on Chrome 158, and clears it on Chrome 159+', async () => {
    const calls = [];
    const chromeApi = { declarativeNetRequest: { updateSessionRules: async options => { calls.push(options); } } };
    assert.equal(await installProviderUserAgentRule(chromeApi, { userAgent: REDUCED_158 }), true);
    assert.equal(calls[0].addRules[0].action.requestHeaders[0].value, REDUCED_157);
    assert.deepEqual(calls[0].removeRuleIds, [RULE_ID]);
    assert.equal(await installProviderUserAgentRule(chromeApi, { userAgent: REDUCED_159 }), false);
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
