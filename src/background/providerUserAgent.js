/**
 * Alloha's stream CDN (the Allplay player on stravers.live / stloadi.live / allarknow.online)
 * answers 403 to two specific User-Agent strings on Chrome 158 Windows:
 *  - Chrome 158's reduced string «… Chrome/158.0.0.0 Safari/537.36» on some userplay edges;
 *  - non-zero full build strings like «… Chrome/158.0.8127.38 Safari/537.36» on r506.userplay.live,
 *    play-revers.live and reserve-stream.com (measured live 2026-12-01).
 *
 * A standard reduced User-Agent one major earlier («Chrome/157.0.0.0») passes every CDN mirror
 * with 200 OK (measured live 2026-12-01 on r506, r502, r404 and reserve-stream.com). Apply it
 * ONLY on Chrome 158 and ONLY to external CDN requests (never the player server itself, whose
 * `/bnsi/movies` session check expects the page's own User-Agent). Once Chrome updates to 159+,
 * the rule clears automatically.
 */
(function (global) {
    'use strict';

    const RULE_ID = 5080;
    // Allplay player origins (Alloha, KinoGo, Ex-FS mirrors): the requests they make.
    const PLAYER_DOMAINS = ['stravers.live', 'allarknow.online', 'stloadi.live'];
    const BLOCKED_REDUCED_MAJOR = 158;
    const COMPATIBLE_REDUCED_MAJOR = 157;

    /**
     * Returns a compatible reduced User-Agent for Allplay CDN requests on affected Chrome majors
     * (Chrome/158.0.0.0 -> Chrome/157.0.0.0), or null when Chrome's own string should pass untouched.
     */
    function compatibleCdnUserAgent(userAgent) {
        const text = String(userAgent || '');
        const reduced = /Chrome\/(\d+)\.0\.0\.0\b/.exec(text);
        if (!reduced || Number(reduced[1]) !== BLOCKED_REDUCED_MAJOR) return null;
        return text.replace(reduced[0], `Chrome/${COMPATIBLE_REDUCED_MAJOR}.0.0.0`);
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
        const userAgent = compatibleCdnUserAgent(navigatorApi?.userAgent);
        await dnr.updateSessionRules({ removeRuleIds: [RULE_ID], addRules: userAgent ? [buildRule(userAgent)] : [] });
        return Boolean(userAgent);
    }

    const api = {
        RULE_ID, PLAYER_DOMAINS, BLOCKED_REDUCED_MAJOR, COMPATIBLE_REDUCED_MAJOR,
        compatibleCdnUserAgent, fullVersionUserAgent: compatibleCdnUserAgent,
        buildRule, installProviderUserAgentRule
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.ProviderUserAgent = api;
})(typeof self !== 'undefined' ? self : globalThis);
