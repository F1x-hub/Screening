/**
 * MovieDetailsPlayerSurface - the single owner of what MovieDetails renders
 * into #videoContainer.
 *
 * Parsers may still render their own players into the container through
 * renderPlayer(); everything MovieDetails itself mounts (frames, native
 * wrappers, placeholders, the poster fallback, resets) goes through here so
 * URL validation, escaping and reset semantics stay in one place. Overlays
 * that must survive resets live outside the container (see .player-stage).
 */
// Exact frame hostnames only; add a provider after its live sandbox check.
const SANDBOX_PROVIDERS = Object.freeze([]);
const PROVIDER_SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-presentation';

class MovieDetailsPlayerSurface {
    constructor({ getContainer } = {}) {
        if (typeof getContainer !== 'function') throw new TypeError('PlayerSurface needs getContainer()');
        this.getContainer = getContainer;
    }

    // Provider and embed URLs come from scraped pages or third-party APIs.
    // Only web/extension schemes may become frame or image sources.
    static getSafeWebUrl(url) {
        const value = String(url || '').trim();
        if (!value) return null;
        try {
            const base = typeof window !== 'undefined' ? window.location?.href : undefined;
            const parsed = new URL(globalThis.BalancerDomains?.actualize?.(value) ?? value, base);
            return ['https:', 'http:', 'chrome-extension:'].includes(parsed.protocol) ? parsed.href : null;
        } catch {
            return null;
        }
    }

    static escapeAttribute(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    static getProviderSandbox(url) {
        const safeUrl = MovieDetailsPlayerSurface.getSafeWebUrl(url);
        if (!safeUrl) return null;
        const parsed = new URL(safeUrl);
        if (!['https:', 'http:'].includes(parsed.protocol)
            || (typeof window !== 'undefined' && parsed.origin === window.location?.origin)) return null;
        return SANDBOX_PROVIDERS.includes(parsed.hostname) ? PROVIDER_SANDBOX : null;
    }

    static releaseMediaIn(container) {
        if (!container || typeof container.querySelectorAll !== 'function') return;
        try {
            container.querySelectorAll('video').forEach(video => {
                try {
                    video._movieExtensionStopStallWatch?.();
                    video._movieExtensionHls?.destroy?.();
                    video._movieExtensionHls = null;
                } catch { /* ignore */ }
                try {
                    video.pause?.();
                    video.removeAttribute?.('src');
                    video.load?.();
                } catch { /* ignore */ }
            });
            container.querySelectorAll('iframe').forEach(iframe => {
                try {
                    iframe.src = 'about:blank';
                } catch { /* ignore */ }
            });
        } catch {
            // Minimal test containers may not implement full DOM media methods.
        }
    }

    static renderFrameInto(container, url, { allow, title = 'Video player', sandbox = null } = {}) {
        const safeUrl = MovieDetailsPlayerSurface.getSafeWebUrl(url);
        if (!safeUrl || !container) return false;
        if (sandbox !== null && sandbox !== MovieDetailsPlayerSurface.getProviderSandbox(safeUrl)) return false;
        MovieDetailsPlayerSurface.releaseMediaIn(container);
        const escape = MovieDetailsPlayerSurface.escapeAttribute;
        const allowAttribute = allow ? ` allow="${escape(allow)}"` : '';
        const sandboxAttribute = sandbox ? ` sandbox="${escape(sandbox)}"` : '';
        container.innerHTML = `<iframe class="player-surface__media" src="${escape(safeUrl)}" allowfullscreen${allowAttribute}${sandboxAttribute} title="${escape(title)}"></iframe>`;
        return true;
    }

    get container() {
        return this.getContainer() || null;
    }

    clear() {
        const container = this.container;
        if (container) {
            MovieDetailsPlayerSurface.releaseMediaIn(container);
            container.innerHTML = '';
        }
    }

    showPlaceholder(message) {
        const container = this.container;
        if (!container) return;
        MovieDetailsPlayerSurface.releaseMediaIn(container);
        container.innerHTML = `<div class="video-placeholder"><span>${MovieDetailsPlayerSurface.escapeAttribute(message)}</span></div>`;
    }

    /** @returns {boolean} false when the URL is rejected; a placeholder is shown instead. */
    mountFrame(url, options = {}) {
        if (MovieDetailsPlayerSurface.renderFrameInto(this.container, url, options)) return true;
        const message = 'Источник прислал неверный адрес видео.';
        this.showPlaceholder(globalThis.PlayerLocale?.t?.('source_bad_address', {}, message) || message);
        return false;
    }

    mountElement(element) {
        const container = this.container;
        if (!container || !element) return;
        MovieDetailsPlayerSurface.releaseMediaIn(container);
        container.innerHTML = '';
        container.appendChild(element);
    }

    /** @returns {Element|null} the play button of the poster fallback */
    showPoster(posterUrl) {
        const container = this.container;
        if (!container) return null;
        MovieDetailsPlayerSurface.releaseMediaIn(container);
        container.innerHTML = '<div class="player-surface__poster"><button class="player-surface__primary-action" id="mainPlayBtn" type="button" aria-label="Play"><svg data-icon="PLAY" aria-hidden="true" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3.9C5 2.9 5.9 2.3 6.7 2.9L16.2 8.9C17 9.5 17 10.5 16.2 11.1L6.7 17.1C5.9 17.7 5 17.1 5 16.1Z"/></svg></button></div>';
        const safeUrl = MovieDetailsPlayerSurface.getSafeWebUrl(posterUrl);
        const poster = container.querySelector?.('.player-surface__poster');
        if (poster && safeUrl) poster.style.backgroundImage = `url(${JSON.stringify(safeUrl)})`;
        return container.querySelector?.('#mainPlayBtn') || null;
    }
}

if (typeof window !== 'undefined') {
    window.MovieDetailsPlayerSurface = MovieDetailsPlayerSurface;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { MovieDetailsPlayerSurface };
}
