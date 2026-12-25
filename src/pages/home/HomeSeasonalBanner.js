/**
 * HomeSeasonalBanner
 *
 * Presents the active season on Home. SeasonalThemeService decides whether a
 * season is active and enabled; this module only owns the banner copy and its
 * per-season dismissal. A season with a scene of its own is never removed: it starts as
 * a strip, which leaves the first screen to the hero and the viewer's own rows, and a
 * mark remembers a scene the viewer has opened until it is collapsed again.
 */
(function (global) {
    'use strict';

    const DISMISS_KEY = 'movieExtensionSeasonBannerDismissed';
    const OPEN_KEY = 'movieExtensionSeasonSceneOpen';

    class HomeSeasonalBanner {
        constructor(root = document.getElementById('season-banner')) {
            this.root = root;
            this.title = root?.querySelector('.season-banner__title') || null;
            this.message = root?.querySelector('.season-banner__message') || null;
            this.cta = root?.querySelector('.season-banner__cta') || null;
            this.closeButton = root?.querySelector('.season-banner__close') || null;
            this.signHost = typeof document !== 'undefined' ? document.getElementById?.('season-marquee') || null : null;
            this.sign = null;
            this.signRequest = 0;
            this.season = null;

            this.closeButton?.addEventListener('click', () => this.dismiss());
            this.unsubscribe = global.SeasonalThemeService?.subscribe?.(() => this.render()) || null;
        }

        static getSeasonToken(season) {
            return season ? `${season.id}-${season.year}` : '';
        }

        isMarked(key, season) {
            try {
                return global.localStorage?.getItem(key) === HomeSeasonalBanner.getSeasonToken(season);
            } catch {
                return false;
            }
        }

        setMark(key, marked) {
            try {
                if (marked) global.localStorage?.setItem(key, HomeSeasonalBanner.getSeasonToken(this.season));
                else global.localStorage?.removeItem(key);
            } catch {
                // The choice still applies for this page view.
            }
        }

        dismiss() {
            if (!this.season) return;
            this.setMark(DISMISS_KEY, true);
            this.hide();
        }

        hide() {
            if (this.root) this.root.hidden = true;
            this.hideSign();
        }

        hideSign() {
            this.signRequest += 1;
            this.sign?.destroy();
            this.sign = null;
            if (this.signHost) {
                this.signHost.hidden = true;
                this.signHost.dataset.off = '';
            }
        }

        /* The New Year sign is a scene of its own, loaded only while the season is on.
           Collapsed or not, it stays on Home, so there is always a way back to it. */
        showSign(season, service) {
            if (this.root) this.root.hidden = true;
            if (!this.signHost) return;
            this.signHost.hidden = false;
            delete this.signHost.dataset.off;
            if (this.sign) {
                this.sign.update();
                return;
            }
            const request = ++this.signRequest;
            service.loadRuntime(season.id, 'sign')
                .then(() => {
                    if (request !== this.signRequest || !global.NewYearScene) return;
                    this.sign = new global.NewYearScene(this.signHost, {
                        season,
                        translate: key => this.translate(key),
                        collapsed: !this.isMarked(OPEN_KEY, season),
                        onCollapsedChange: collapsed => this.setMark(OPEN_KEY, !collapsed)
                    });
                })
                .catch(error => {
                    console.warn('HomeSeasonalBanner: the season sign is unavailable', error);
                    this.hideSign();
                });
        }

        translate(key) {
            const fullKey = `home.season.${this.season.id}.${key}`;
            const value = global.i18n?.get?.(fullKey);
            return typeof value === 'string' && value !== fullKey ? value : '';
        }

        getMessage(date) {
            const service = global.SeasonalThemeService;
            const days = service.getDaysUntilPeak(this.season, date);
            if (days === 0) return this.translate('today');
            if (days < 0) return this.translate('after');

            const locale = global.i18n?.currentLocale || 'en';
            let form;
            try {
                form = new Intl.PluralRules(locale).select(days);
            } catch {
                form = 'other';
            }
            const template = this.translate(`before.${form}`) || this.translate('before.other');
            return template.replace('{count}', String(days));
        }

        render(date) {
            const service = global.SeasonalThemeService;
            if (!this.root || !service) return;

            const season = service.getActiveDecor(date);
            this.season = season;
            if (!season) {
                this.hide();
                return;
            }
            if (service.SEASONS.find(item => item.id === season.id)?.runtime) {
                this.showSign(season, service);
                return;
            }
            this.hideSign();
            if (this.isMarked(DISMISS_KEY, season)) {
                this.hide();
                return;
            }

            if (this.title) this.title.textContent = this.translate('title');
            if (this.message) this.message.textContent = this.getMessage(date);
            if (this.cta) {
                const label = this.translate('cta');
                this.cta.textContent = label;
                this.cta.hidden = !label || !season.ctaHref;
                if (season.ctaHref) this.cta.setAttribute('href', season.ctaHref);
                else this.cta.removeAttribute('href');
            }
            if (this.closeButton) {
                const label = this.translate('dismiss');
                this.closeButton.setAttribute('aria-label', label);
                this.closeButton.title = label;
            }
            this.root.dataset.season = season.id;
            this.root.hidden = false;
        }
    }

    global.HomeSeasonalBanner = HomeSeasonalBanner;
})(typeof window !== 'undefined' ? window : globalThis);
