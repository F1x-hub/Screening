/**
 * CursorService
 *
 * The single runtime owner of the extension's own cursors: whether they are on, which
 * variant, its size and roundness. It draws the cursor images from those settings and
 * hands them to src/shared/styles/cursors.css through its --cursor-* variables. The
 * stylesheet already holds the default set, so a page with default settings (or without
 * this script) needs nothing from here; any other choice is written into one <style>.
 *
 * Runs synchronously in <head>, before the first paint, like ThemeService. A change
 * applies at once on every open page through the `storage` event.
 */
(function (global) {
    'use strict';

    const STORAGE_KEY = 'movieExtensionCursor';
    const STYLE_ID = 'extension-cursor-settings';

    const LIMITS = Object.freeze({
        size: { min: 24, max: 32, step: 2 },
        softness: { min: 1, max: 3.2, step: 0.1 },
    });

    // Light ink is the dark theme's, and the player's in both themes.
    const INKS = Object.freeze({
        dark: { fill: '#f4f4f5', edge: '#09090b' },
        light: { fill: '#18181b', edge: '#ffffff' },
    });

    const OUTLINE = 1.3;
    const round2 = value => +value.toFixed(2);
    const encodeColor = color => color.replace('#', '%23');

    /*
     * A variant draws the five cursors in a 24-unit box. Each cursor is a thin skeleton
     * under a thick round stroke, so softness is one radius for every edge. Hotspots are
     * in the same 24-unit box and are scaled with the size.
     */
    const ARROW = 'M5.2 4.6L5.2 16.4L8.2 13.8L10.4 18.4L11.5 17.9L9.5 13.3L13.6 13.3Z';
    const TEXT_BAR = 'M9.4 4.2H14.6M12 4.2V19.8M9.4 19.8H14.6';

    function textBar(softness, { fill, edge }) {
        const bar = 1.6 + softness * 0.25;
        return `<path d='${TEXT_BAR}' fill='none' stroke='${edge}' stroke-width='${round2(bar + 2 * OUTLINE)}' stroke-linecap='round' stroke-linejoin='round'/>`
            + `<path d='${TEXT_BAR}' fill='none' stroke='${fill}' stroke-width='${round2(bar)}' stroke-linecap='round'/>`;
    }

    const fingerWidth = softness => 2.9 * Math.min(1, 0.55 + softness * 0.18) + 0.6;

    /*
     * The hands for something that can be dragged: open over it (grab), closed while it is
     * held (grabbing). The same fingers and palm as the pointing hand, with creases between
     * the fingers. Both variants draw them, in their own ink.
     */
    const OPEN_HAND = { fingers: 'M9.4 6.2V12M12.2 4.8V12M15 5.4V12M17.6 7.4V12.6', thumb: 'M8.4 15.6L5.4 12.2', palm: [7.6, 10.6, 10.8, 8.4], creases: 'M10.8 7.6V11M13.6 6.8V11M16.3 8.6V11.4' };
    const CLOSED_HAND = { fingers: 'M9.4 9.8V11.6M12.2 9.2V11.6M15 9.4V11.6M17.6 10.4V12', thumb: 'M8.6 15L6.6 13.2', palm: [7.6, 10.6, 10.8, 8], creases: 'M10.8 10.2V12.2M13.6 10V12.2M16.3 10.6V12.6' };

    function hand({ fingers, thumb, palm: [x, y, width, height], creases }, softness, { fill, edge }) {
        const finger = fingerWidth(softness);
        const layer = (color, extra) => `<g fill='${color}' stroke='${color}' stroke-linecap='round' stroke-linejoin='round'>`
            + `<path d='${fingers}' stroke-width='${round2(finger + extra)}' fill='none'/>`
            + `<path d='${thumb}' stroke-width='${round2(finger - 0.3 + extra)}' fill='none'/>`
            + `<rect x='${x}' y='${y}' width='${width}' height='${height}' rx='${round2(1.5 + softness)}' stroke-width='${round2(extra)}'/></g>`;
        return layer(edge, 2 * OUTLINE) + layer(fill, 0)
            + `<path d='${creases}' stroke='${edge}' stroke-width='0.9' stroke-linecap='round' opacity='0.55'/>`;
    }

    const hands = (softness, ink) => ({ grab: hand(OPEN_HAND, softness, ink), grabbing: hand(CLOSED_HAND, softness, ink) });
    const HAND_HOTSPOTS = { grab: [12.4, 12], grabbing: [12.4, 13] };

    /*
     * Pixel-art pictures, 64×64 PNG (2× of the 32px maximum, sharp on HiDPI), shrunk from
     * the owner's 256px .cur files. A picture is one <image> in the 24-unit box, so size
     * still applies; it has its own colours, so the theme's ink and softness do not.
     */
    const kittyImage = base64 => `<image href='data:image/png;base64,${base64}' width='24' height='24'/>`;
    const KITTY_ARROW = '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';
    const KITTY_HAND = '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';

    const VARIANTS = Object.freeze({
        soft: {
            hotspots: { default: [5.2, 4.6], pointer: [10.2, 3.2], text: [12, 12], ...HAND_HOTSPOTS },
            draw(softness, { fill, edge }) {
                const r = softness;
                const arrow = `<path d='${ARROW}' fill='${edge}' stroke='${edge}' stroke-width='${round2(2 * r + 2 * OUTLINE)}' stroke-linejoin='round'/>`
                    + `<path d='${ARROW}' fill='${fill}' stroke='${fill}' stroke-width='${round2(2 * r)}' stroke-linejoin='round'/>`;

                const finger = fingerWidth(r);
                const handLayer = (color, extra) => `<g fill='${color}' stroke='${color}' stroke-linecap='round' stroke-linejoin='round'>`
                    + `<path d='M10.2 4.4V13' stroke-width='${round2(finger + extra)}' fill='none'/>`
                    + `<path d='M13.3 10.6V13M16 11.2V13.4M18.4 12.4V14' stroke-width='${round2(finger - 0.2 + extra)}' fill='none'/>`
                    + `<path d='M10.4 15.4L6.6 12.8' stroke-width='${round2(finger - 0.3 + extra)}' fill='none'/>`
                    + `<rect x='9.4' y='12.4' width='10' height='7' rx='${round2(1.5 + r)}' stroke-width='${round2(extra)}'/></g>`;
                const pointer = handLayer(edge, 2 * OUTLINE) + handLayer(fill, 0)
                    + `<path d='M11.8 12.6V14M14.6 12.9V14.4M17.2 13.4V14.8' stroke='${edge}' stroke-width='0.9' stroke-linecap='round' opacity='0.55'/>`;

                return { default: arrow, pointer, text: textBar(r, { fill, edge }), ...hands(r, { fill, edge }) };
            },
        },
        // A kitten with a heart, and a hand over a sakura blossom; the bar and the grabbing hands in their colours.
        kitty: {
            ink: { fill: '#ffffff', edge: '#4678d5' },
            hotspots: { default: [0.8, 0.8], pointer: [2.6, 0.4], text: [12, 12], ...HAND_HOTSPOTS },
            draw(softness, ink) {
                return { default: kittyImage(KITTY_ARROW), pointer: kittyImage(KITTY_HAND), text: textBar(softness, ink), ...hands(softness, ink) };
            },
        },
    });

    const inkOf = (variant, inkName) => variant.ink || INKS[inkName] || INKS.dark;

    const DEFAULTS = Object.freeze({ enabled: true, variant: 'soft', size: 28, softness: 2.2 });
    const FALLBACKS = Object.freeze({ default: 'default', pointer: 'pointer', text: 'text', grab: 'grab', grabbing: 'grabbing' });

    const listeners = new Set();

    function clampToStep(value, { min, max, step }, fallback) {
        const number = Number(value);
        if (!Number.isFinite(number)) return fallback;
        const stepped = Math.round((Math.min(max, Math.max(min, number)) - min) / step) * step + min;
        return round2(stepped);
    }

    function normalize(value) {
        const source = value && typeof value === 'object' ? value : {};
        return {
            enabled: source.enabled !== false,
            variant: Object.hasOwn(VARIANTS, source.variant) ? source.variant : DEFAULTS.variant,
            size: clampToStep(source.size, LIMITS.size, DEFAULTS.size),
            softness: clampToStep(source.softness, LIMITS.softness, DEFAULTS.softness),
        };
    }

    const isDefault = settings => Object.keys(DEFAULTS).every(key => settings[key] === DEFAULTS[key]);

    function readSettings() {
        try {
            const raw = global.localStorage?.getItem(STORAGE_KEY);
            return normalize(raw ? JSON.parse(raw) : null);
        } catch {
            return normalize(null);
        }
    }

    function writeSettings(settings) {
        try {
            if (isDefault(settings)) global.localStorage?.removeItem(STORAGE_KEY);
            else global.localStorage?.setItem(STORAGE_KEY, JSON.stringify(settings));
        } catch (error) {
            console.warn('CursorService: could not persist the cursor', error);
        }
    }

    function svg(body, size) {
        return `<svg xmlns='http://www.w3.org/2000/svg' width='${size}' height='${size}' viewBox='0 0 24 24'>${body}</svg>`;
    }

    /** The cursor images of one ink as `data:` URIs, for previews. */
    function images(settings, inkName = 'dark') {
        const chosen = normalize(settings);
        const variant = VARIANTS[chosen.variant];
        const bodies = variant.draw(chosen.softness, inkOf(variant, inkName));
        return Object.fromEntries(Object.entries(bodies).map(([name, body]) => [
            name, `data:image/svg+xml,${encodeURIComponent(svg(body, chosen.size))}`,
        ]));
    }

    /** The values of --cursor-default, --cursor-pointer, --cursor-text, --cursor-grab and --cursor-grabbing for one ink. */
    function variables(settings, inkName = 'dark') {
        const chosen = normalize(settings);
        if (!chosen.enabled) return { ...FALLBACKS };
        const variant = VARIANTS[chosen.variant];
        const ink = inkOf(variant, inkName);
        const bodies = variant.draw(chosen.softness, { fill: encodeColor(ink.fill), edge: encodeColor(ink.edge) });
        const scale = chosen.size / 24;
        return Object.fromEntries(Object.entries(bodies).map(([name, body]) => {
            const [x, y] = variant.hotspots[name];
            return [name, `url("data:image/svg+xml,${svg(body, chosen.size)}") ${Math.round(x * scale)} ${Math.round(y * scale)}, ${FALLBACKS[name]}`];
        }));
    }

    const PLAYER_SURFACES = '.player-surface__content, .video-wrapper, .player-clean, .native-player-wrapper';

    /** The stylesheet for settings other than the defaults; empty for the defaults. */
    function styleText(settings) {
        const chosen = normalize(settings);
        if (isDefault(chosen)) return '';
        const block = inkName => Object.entries(variables(chosen, inkName))
            .map(([name, value]) => `--cursor-${name}: ${value};`).join(' ');
        // A variant with its own colours looks the same everywhere: one block, not three.
        const inks = chosen.enabled && VARIANTS[chosen.variant].ink
            ? `:root, .dark-theme, .light-theme, ${PLAYER_SURFACES} { ${block('dark')} }\n`
            : `:root, .dark-theme { ${block('dark')} }\n`
                + `.light-theme { ${block('light')} }\n`
                + `${PLAYER_SURFACES} { ${block('dark')} }\n`;
        return inks
            + `@media (forced-colors: active), (prefers-contrast: more) { :root, .dark-theme, .light-theme, ${PLAYER_SURFACES} { --cursor-default: default; --cursor-pointer: pointer; --cursor-text: text; --cursor-grab: grab; --cursor-grabbing: grabbing; } }\n`;
    }

    function applyStyle(settings) {
        if (typeof document === 'undefined') return;
        const css = styleText(settings);
        let style = document.getElementById(STYLE_ID);
        if (!css) {
            style?.remove();
            return;
        }
        if (!style) {
            style = document.createElement('style');
            style.id = STYLE_ID;
        }
        style.textContent = css;
        // Last in <head>, so it follows cursors.css whatever order the page links things in.
        (document.head || document.documentElement).append(style);
    }

    function notify(settings) {
        listeners.forEach(listener => {
            try {
                listener(settings);
            } catch (error) {
                console.error('CursorService listener failed', error);
            }
        });
    }

    function apply(settings = readSettings()) {
        const chosen = normalize(settings);
        applyStyle(chosen);
        notify(chosen);
        return chosen;
    }

    function update(changes) {
        const settings = normalize({ ...readSettings(), ...changes });
        writeSettings(settings);
        return apply(settings);
    }

    function reset() {
        writeSettings(normalize(null));
        return apply(normalize(null));
    }

    const api = {
        DEFAULTS,
        LIMITS,
        VARIANTS: Object.keys(VARIANTS),
        normalize,
        getSettings: readSettings,
        update,
        reset,
        apply,
        images,
        variables,
        styleText,
        subscribe(listener) {
            if (typeof listener !== 'function') return () => {};
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
    };

    global.CursorService = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;

    if (typeof document !== 'undefined') {
        global.addEventListener?.('storage', event => {
            if (event.key === STORAGE_KEY || event.key === null) apply();
        });
        apply();
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => applyStyle(readSettings()), { once: true });
        }
    }
})(typeof window !== 'undefined' ? window : globalThis);
