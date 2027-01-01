(function (global) {
    'use strict';

    // Values are copied only from these closed sets, never from URL/error text.
    const SOURCES = new Set(['animego', 'aniliberty', 'dreamcast', 'animevost', 'vidlink', 'vidfast', 'seasonvar', 'exfs', 'kinogo', 'rutube', 'officialyt', 'collaps', 'alloha', 'veoveo', 'kodik', 'torrent']);
    const RESOURCES = new Set(['manifest', 'level', 'init', 'fragment', 'key', 'file', 'subtitle', 'iframe', 'preview']);

    function ownData(value, key) {
        if (!value || (typeof value !== 'object' && typeof value !== 'function')) return undefined;
        try {
            const descriptor = Object.getOwnPropertyDescriptor(value, key);
            return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
        } catch {
            return undefined;
        }
    }

    function safeSourceId(value) {
        if (typeof value !== 'string') return 'unknown';
        const id = value.startsWith('parser:') ? value.slice(7) : value;
        return SOURCES.has(id) ? id : 'unknown';
    }

    function httpStatus(error) {
        const response = ownData(error, 'response');
        for (const value of [ownData(error, 'status'), ownData(response, 'code'), ownData(error, 'code')]) {
            if (Number.isInteger(value) && value >= 400 && value <= 599) return value;
        }
        return undefined;
    }

    function errorCategory(error) {
        const name = ownData(error, 'name');
        const message = ownData(error, 'message');
        const responseText = ownData(ownData(error, 'response'), 'text');
        if (responseText === 'POLICY_VIOLATION' || message === 'POLICY_VIOLATION') return 'policy';
        if (message === 'decode_failed') return 'decode';
        if (name === 'AbortError') return 'aborted';
        if (name === 'TimeoutError') return 'timeout';
        if (name === 'NetworkError') return 'network';
        if (httpStatus(error) !== undefined) return 'http';
        return 'unknown';
    }

    function sanitizeError(error) {
        const category = errorCategory(error);
        const code = httpStatus(error);
        return category === 'http' ? { category, code } : { category };
    }

    // Deliberately ignores every part of the URL, including path and origin.
    function redactUrl(_url, providerId, resource = 'unknown') {
        return { providerId: safeSourceId(providerId), resource: RESOURCES.has(resource) ? resource : 'unknown' };
    }

    function hostOf(url) {
        try {
            const { protocol, hostname } = new URL(url);
            return /^https?:$/.test(protocol) ? hostname : '';
        } catch {
            return '';
        }
    }

    /**
     * What the admin's «Диагностика» says of a source that failed: the HTTP status, the site,
     * hls.js's name of the error and the error's own words. An address is cut down to its site
     * and a long run of characters (a key, a signature) is dropped.
     * @param {{error?: *, url?: string, data?: Object, status?: number}} failure - `data` is hls.js's
     * @returns {{httpStatus?: number, detail?: string}}
     */
    function failureFacts({ error, url, data, status } = {}) {
        const words = [hostOf(url)];
        const hlsError = ownData(data, 'details');
        if (typeof hlsError === 'string' && /^[A-Za-z]{3,40}$/.test(hlsError)) words.push(hlsError);
        try {
            if (error?.code >= 1 && error.code <= 4) words.push(`MediaError ${error.code}`);
            words.push(String(error?.message || '')
                .replace(/\b[a-z][a-z\d+.-]*:\/\/[^\s"'<>]+/gi, address => hostOf(address) || '…')
                .replace(/[\w+/=%-]{32,}/g, '…').trim().slice(0, 160));
        } catch { /* An error that cannot be read has no words. */ }
        const detail = words.filter(Boolean).join(' · ');
        const code = httpStatus({ status }) ?? httpStatus(error) ?? httpStatus(data);
        return { ...(code && { httpStatus: code }), ...(detail && { detail }) };
    }

    const api = Object.freeze({ safeSourceId, errorCategory, sanitizeError, redactUrl, failureFacts });
    global.PlayerDiagnostics = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
