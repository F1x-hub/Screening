/**
 * Alloha's stream CDN (the Allplay player on stravers.live) answers 403 to one exact
 * User-Agent: the reduced string every Chrome 158 on Windows sends,
 * «… Chrome/158.0.0.0 Safari/537.36» (measured 2026-12-01: 157, 159, the full
 * 158.0.7400.50, Mac and Edge strings all pass). The player then retries its three
 * mirrors forever and the controls flicker between play and pause.
 *
 * The fix sends Chrome's own full version instead of the reduced «.0.0.0», only on
 * requests Allplay player frames make to other hosts (the CDN): the same browser, told
 * precisely. The CDN does not tie its links to the User-Agent that asked for them.
 */
(function (global) {
    'use strict';

    const RULE_ID = 5080;
    // Allplay player origins (Alloha, KinoGo, Ex-FS mirrors): the requests they make.
    const PLAYER_DOMAINS = ['stravers.live', 'allarknow.online', 'stloadi.live'];

    /** The User-Agent with the reduced «Chrome/N.0.0.0» replaced by the full version, or null when nothing changes. */
    function fullVersionUserAgent(userAgent, fullVersionList) {
        const text = String(userAgent || '');
        const reduced = /Chrome\/(\d+)\.0\.0\.0\b/.exec(text);
        if (!reduced) return null;
        const entry = (Array.isArray(fullVersionList) ? fullVersionList : [])
            .find(item => /^(Google Chrome|Chromium)$/.test(item?.brand) && String(item.version).split('.')[0] === reduced[1]);
        const version = String(entry?.version || '');
        if (!/^\d+\.\d+\.\d+\.\d+$/.test(version) || version === `${reduced[1]}.0.0.0`) return null;
        return text.replace(reduced[0], `Chrome/${version}`);
    }

    function buildRule(userAgent) {
        return {
            id: RULE_ID,
            priority: 1,
            action: { type: 'modifyHeaders', requestHeaders: [{ header: 'user-agent', operation: 'set', value: userAgent }] },
            // Only the stream CDN: the player's own server ties its session to the User-Agent
            // the page loaded with and answers 404 to `/bnsi/movies` under another one.
            condition: { initiatorDomains: PLAYER_DOMAINS, excludedRequestDomains: PLAYER_DOMAINS, resourceTypes: ['xmlhttprequest', 'media', 'other'] }
        };
    }

    /** Installs (or clears) the session rule; safe to call on every service worker start. */
    async function installProviderUserAgentRule(chromeApi = global.chrome, navigatorApi = global.navigator) {
        const dnr = chromeApi?.declarativeNetRequest;
        if (!dnr?.updateSessionRules) return false;
        let userAgent;
        try {
            const data = await navigatorApi?.userAgentData?.getHighEntropyValues?.(['fullVersionList']);
            userAgent = fullVersionUserAgent(navigatorApi?.userAgent, data?.fullVersionList);
        } catch { userAgent = null; }
        await dnr.updateSessionRules({ removeRuleIds: [RULE_ID], addRules: userAgent ? [buildRule(userAgent)] : [] });
        return Boolean(userAgent);
    }

    const api = { RULE_ID, PLAYER_DOMAINS, fullVersionUserAgent, buildRule, installProviderUserAgentRule };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.ProviderUserAgent = api;
})(typeof self !== 'undefined' ? self : globalThis);
