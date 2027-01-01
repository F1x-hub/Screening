/**
 * External poster URLs used by Random and its compact MovieCard.
 * The hosts come from Kinopoisk search fixtures, Kinopoisk/OpenMovieDB DTOs,
 * and TMDBService.getImageUrl. Yandex poster sizes are extensionless, and CDN
 * query parameters may select an image variant, so neither is discarded.
 */
class PosterUrl {
    static safe(value) {
        if (typeof value !== 'string' || !value.trim() || value.length > 2048) return '';
        if (Array.from(value).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return '';

        try {
            const input = value.trim();
            const url = new URL(input.startsWith('//') ? `https:${input}` : input);
            const host = url.hostname.toLowerCase();
            const paths = {
                'avatars.mds.yandex.net': '/',
                'st.kp.yandex.net': '/images/',
                'image.tmdb.org': '/t/p/',
                'image.openmoviedb.com': '/',
                'us-central1-movielistdb-13208.cloudfunctions.net': '/tmdbImageProxy'
            };
            // Kinopoisk also serves its posters from per-client Yandex CDN hosts,
            // e.g. https://cdnrrviubnyuntopbez5.svc.cdn.yandex.net/get-kinopoisk-image/….
            const prefix = Object.prototype.hasOwnProperty.call(paths, host)
                ? paths[host]
                : (/^[a-z0-9-]+\.svc\.cdn\.yandex\.net$/.test(host) ? '/get-kinopoisk-image/' : null);
            if (!prefix || url.username || url.password || url.port) return '';
            // URL.port hides default ports; reject explicit ports as well.
            const authority = input.replace(/^(?:https?:)?\/\//i, '').split(/[/?#]/, 1)[0];
            if (/:\d+$/.test(authority)) return '';
            if (url.protocol === 'http:') url.protocol = 'https:';
            if (url.protocol !== 'https:' || !url.pathname.startsWith(prefix)) return '';
            if (host === 'us-central1-movielistdb-13208.cloudfunctions.net') {
                const proxyPath = url.searchParams.get('path') || '';
                if (url.pathname !== '/tmdbImageProxy'
                    || !/^\/(?:w92|w154|w185|w300|w342|w500|w780|w1280|h632)\/[A-Za-z0-9_-]{4,128}\.(?:jpg|jpeg|png|webp)$/i.test(proxyPath)) {
                    return '';
                }
            }
            return url.href;
        } catch {
            return '';
        }
    }
}

if (typeof window !== 'undefined') window.PosterUrl = PosterUrl;
if (typeof globalThis !== 'undefined') globalThis.PosterUrl = PosterUrl;
if (typeof module !== 'undefined' && module.exports) module.exports = { PosterUrl };
