/**
 * Shared back-to-top control for extension pages.
 * Uses the popup feed, its container fallback, or the document scroll on full pages.
 */
class BackToTop {
    static BUTTON_ID = 'backToTopButton';
    static VISIBILITY_THRESHOLD = 240;
    static cleanup = null;

    static dispose() {
        const cleanup = BackToTop.cleanup;
        BackToTop.cleanup = null;
        cleanup?.();
    }

    static init() {
        if (!document.body || document.getElementById(BackToTop.BUTTON_ID)) {
            return;
        }

        const button = document.createElement('button');
        button.id = BackToTop.BUTTON_ID;
        button.type = 'button';
        button.className = 'back-to-top';
        // translatePage() writes both again when the language arrives later or changes.
        button.dataset.i18n = '[title,aria-label]app.to_top';
        button.title = globalThis.i18n?.get('app.to_top') ?? 'Наверх';
        button.setAttribute('aria-label', button.title);
        button.setAttribute('aria-hidden', 'true');
        button.disabled = true;
        button.tabIndex = -1;
        button.innerHTML = `
            <svg data-icon="ARROW_UP" aria-hidden="true" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 16V4M5 9L10 4L15 9"/></svg>
        `;

        const popupContainer = document.querySelector('.popup-container');
        const elementScrollTarget = popupContainer?.querySelector('#feedContent') || popupContainer;
        const usesElementScroll = Boolean(elementScrollTarget);
        const scrollTarget = elementScrollTarget || window;
        const getScrollTop = () => usesElementScroll
            ? elementScrollTarget.scrollTop
            : window.scrollY || document.documentElement.scrollTop;

        const updateVisibility = () => {
            const isVisible = getScrollTop() > BackToTop.VISIBILITY_THRESHOLD;
            button.classList.toggle('is-visible', isVisible);
            button.setAttribute('aria-hidden', String(!isVisible));
            button.disabled = !isVisible;
            button.tabIndex = isVisible ? 0 : -1;
        };

        button.addEventListener('click', () => {
            const prefersReducedMotion = window.matchMedia?.(
                '(prefers-reduced-motion: reduce)'
            ).matches;
            const behavior = prefersReducedMotion ? 'auto' : 'smooth';

            if (usesElementScroll) {
                elementScrollTarget.scrollTo({ top: 0, behavior });
            } else {
                window.scrollTo({ top: 0, behavior });
            }
        });

        scrollTarget.addEventListener('scroll', updateVisibility, { passive: true });
        window.addEventListener('resize', updateVisibility, { passive: true });
        const onPageHide = (event) => {
            if (!event.persisted) BackToTop.dispose();
        };
        window.addEventListener('pagehide', onPageHide);
        BackToTop.cleanup = () => {
            scrollTarget.removeEventListener('scroll', updateVisibility);
            window.removeEventListener('resize', updateVisibility);
            window.removeEventListener('pagehide', onPageHide);
            button.remove();
        };
        document.body.append(button);
        updateVisibility();
    }
}

if (typeof window !== 'undefined') {
    window.BackToTop = BackToTop;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => BackToTop.init(), { once: true });
    } else {
        BackToTop.init();
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = BackToTop;
}
