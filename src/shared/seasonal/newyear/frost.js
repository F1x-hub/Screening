/**
 * New Year season: hoarfrost on the left and right edges of the page's panels.
 *
 * Panels are found, not listed: a block with the solid panel background, rounded
 * corners and room to spare. Each one gets its own frost: which sides, how many
 * patches, which of the pre-rendered patches, how wide, how tall and where along the
 * edge, sized from the panel itself. The choice is seeded by the panel's place on the
 * page (the path, its classes and its position among like siblings), so a panel looks
 * the same on every visit while its neighbours look different. The patches are background layers set through
 * `--ny-frost-*` on the panel (seasonal-newyear.css, `.ny-frosted`), so they lie
 * under the text and leave the panel's own ::before/::after alone.
 */
(function (g) {
    'use strict';

    // Must match FROST_PATCHES and FROST_ANCHORS in scripts/newyear-art/painters.js.
    const PATCHES = 9;
    const ANCHORS = ['top', 'middle', 'bottom'];
    const MIN_W = 160, MIN_H = 34, MIN_RADIUS = 8;
    const CONTROLS = new Set(['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'A', 'LABEL', 'IMG', 'VIDEO', 'CANVAS', 'IFRAME', 'svg', 'NAV']);
    // Posters, the sign and the season's own layers carry their own winter; menus, popovers
    // and the navigation never take seasonal decoration (docs/design-system.md).
    // Home's hero is a poster too; its loading placeholder is not clickable and would pass for a panel.
    const SKIP = '#seasonalDecor, .ny-marquee, .ny-strip, .ny-reveal, .movie-card-component, .featured-card, .nav-header, '
        + '[class*="dropdown"], [class*="popover"], [class*="menu"], [class*="tooltip"], [class*="toast"], '
        + '[role="button"], [role="menu"], [role="listbox"], [role="combobox"], [role="option"], [role="tooltip"], [data-no-frost]';

    const assets = 'src/shared/assets/seasonal/newyear/';
    const url = path => (g.chrome?.runtime?.getURL ? g.chrome.runtime.getURL(assets + path) : '/' + assets + path);
    const rand = (r, a, b) => a + r() * (b - a);
    const pick = (r, list) => list[Math.floor(r() * list.length)];
    // State classes come and go; they must not change which frost a panel has.
    const STATE = /^(?:is-|has-|ny-|js-)|^(?:active|open|opened|closed|hidden|visible|selected|expanded|collapsed|loading|loaded|show|shown|ready|current)$/;

    let observer = null, themeObserver = null, timer = 0, idle = 0, plainCursor = '';
    /* A panel's own background layers (a gradient), kept under the frost. */
    const own = new WeakMap();
    /* The frost chosen for a panel, before it is fitted to the panel's content. */
    const fitted = new WeakMap();

    function themeName() {
        return document.documentElement.classList.contains('light-theme') ? 'light' : 'dark';
    }

    /* A solid, neutral fill: the panels are grayscale, badges and accents are not. */
    function isPanelFill(color) {
        const m = color.match(/[\d.]+/g);
        if (!m) return false;
        const [r, g2, b, a = 1] = m.map(Number);
        return a >= 0.55 && Math.max(r, g2, b) - Math.min(r, g2, b) <= 24;
    }

    function isPanel(el) {
        if (CONTROLS.has(el.tagName) || el.classList.contains('ny-frosted')) return false;
        // The cheap test first: what lies in a skipped part is never measured.
        if (el.closest(SKIP)) return false;
        const box = el.getBoundingClientRect();
        if (box.width < MIN_W || box.height < MIN_H) return false;
        const style = getComputedStyle(el);
        if (parseFloat(style.borderTopLeftRadius) < MIN_RADIUS) return false;
        const image = style.backgroundImage;
        // Pictures (posters, backdrops) stay as they are; a gradient stays under the frost.
        if (image.includes('url(')) return false;
        if (!isPanelFill(style.backgroundColor) && image === 'none') return false;
        // Something to click is a control, however large.
        if (style.cursor !== plainCursor) return false;
        // A panel inside a frosted panel stays clear, so the frost never doubles up.
        return !el.parentElement?.closest('.ny-frosted');
    }

    function readOwnLayers(el) {
        const style = getComputedStyle(el);
        return style.backgroundImage === 'none' ? null : {
            image: style.backgroundImage,
            pos: style.backgroundPosition,
            size: style.backgroundSize,
            repeat: style.backgroundRepeat
        };
    }

    function stableName(n) {
        const cls = [...n.classList].filter(c => !STATE.test(c)).sort().slice(0, 3).join('.');
        return n.tagName.toLowerCase() + (cls ? '.' + cls : '') + (n.id && !/\d{3}/.test(n.id) ? '#' + n.id : '');
    }

    /* Where the panel is: the page and the chain of its ancestors, each with its place among like siblings. */
    function placeOf(el) {
        const parts = [];
        for (let n = el; n && n !== document.body; n = n.parentElement) {
            const name = stableName(n);
            let i = 0;
            for (let s = n.previousElementSibling; s; s = s.previousElementSibling) if (stableName(s) === name) i++;
            parts.push(name + ':' + i);
        }
        return location.pathname + ' ' + parts.reverse().join('>');
    }

    /* A seeded random sequence (FNV-1a of the place, then mulberry32). */
    function seeded(text) {
        let h = 0x811c9dc5;
        for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
        let a = h | 0;
        return function () {
            a = a + 0x6D2B79F5 | 0;
            let t = Math.imul(a ^ a >>> 15, 1 | a);
            t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
            return ((t ^ t >>> 14) >>> 0) / 4294967296;
        };
    }

    /* One patch: a pre-rendered picture, its size and its place on one edge. */
    function patch(r, side, anchor, h, band) {
        const variants = [];
        for (let i = 0; i < PATCHES; i++) if (ANCHORS[i % ANCHORS.length] === anchor) variants.push(i);
        const id = side + pick(r, variants);
        const share = rand(r, 14, 26).toFixed(1);
        let height, top;
        if (band) {
            height = Math.round(band.size * rand(r, 0.8, 1.25));
            top = `top ${Math.round(band.start + band.size * rand(r, -0.1, 0.25))}px`;
        } else {
            height = Math.round(Math.min(Math.max(h * rand(r, 0.8, 1.4), 34), rand(r, 220, 480)));
            top = anchor === 'top' ? 'top 0' : anchor === 'bottom' ? 'bottom 0' : `top ${Math.round(rand(r, 20, 80))}%`;
        }
        // The patch keeps near its drawn proportions (1:2): a low panel gets a narrow
        // frost, not a squashed one, and the width never takes more than a share of the panel.
        const cap = Math.round(Math.min(rand(r, 110, 200), height * rand(r, 0.65, 1)));
        return { id, side, pos: `${side === 'l' ? 'left' : 'right'} 0 ${top}`, share, cap, height };
    }

    function layersFor(el) {
        const r = seeded(placeOf(el));
        const h = el.getBoundingClientRect().height;
        const sides = r() < 0.2 ? [pick(r, ['l', 'r'])] : ['l', 'r'];
        const layers = [];
        sides.forEach(side => {
            const count = h > 420 ? 1 + Math.floor(r() * Math.min(3, h / 320)) : 1;
            if (count === 1) {
                layers.push(patch(r, side, pick(r, ANCHORS), h));
                return;
            }
            // A tall panel: a few patches, each in its own stretch of the edge.
            const size = h / count;
            for (let k = 0; k < count; k++) {
                if (k > 0 && k < count - 1 && r() < 0.35) continue;
                const anchor = k === 0 ? 'top' : k === count - 1 ? 'bottom' : 'middle';
                const band = { start: k * size, size };
                const layer = patch(r, side, anchor, h, band);
                if (k === 0) layer.pos = layer.pos.replace(/top -?\d+px/, 'top 0');
                if (k === count - 1) layer.pos = layer.pos.replace(/top -?\d+px/, 'bottom 0');
                layers.push(layer);
            }
        });
        return layers;
    }

    /*
     * How far the panel's own content stays from each side: text, pictures and controls.
     * Frost may reach a little past that gap, where it has faded, but never lies under
     * the words; a side whose content runs to the edge gets no frost at all.
     */
    function contentGaps(el) {
        const box = el.getBoundingClientRect();
        let left = Infinity, right = Infinity;
        const take = rect => {
            if (!rect.width || !rect.height || rect.bottom < box.top || rect.top > box.bottom) return;
            left = Math.min(left, rect.left - box.left);
            right = Math.min(right, box.right - rect.right);
        };
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        for (let node = walker.nextNode(), seen = 0; node && seen < 400; node = walker.nextNode()) {
            if (!node.data.trim()) continue;
            seen++;
            range.selectNodeContents(node);
            for (const rect of range.getClientRects()) take(rect);
        }
        const solid = el.querySelectorAll('img, svg, video, canvas, button, input, select, textarea, [role="button"]');
        for (let i = 0; i < solid.length && i < 200; i++) take(solid[i].getBoundingClientRect());
        return { l: Math.max(0, left), r: Math.max(0, right) };
    }

    const FADE_REACH = 1.7, MIN_FROST = 26;

    /* The panel's layers: its frost first, then whatever background it had. */
    function paint(el) {
        const theme = themeName();
        const gaps = contentGaps(el);
        const layers = (fitted.get(el) || []).flatMap(layer => {
            const room = gaps[layer.side] * FADE_REACH;
            const width = Math.round(Math.min(layer.cap, room));
            return width < MIN_FROST ? [] : [{ ...layer, width }];
        });
        el.dataset.nyFrost = layers.map(layer => layer.id).join(',');
        const base = own.get(el);
        const list = (items, extra, empty) => [...items, ...(base ? [extra] : [])].join(', ') || empty;
        el.style.setProperty('--ny-frost-img', list(layers.map(layer => `url("${url(`frost-${layer.id}-${theme}.webp`)}")`), base?.image, 'none'));
        el.style.setProperty('--ny-frost-pos', list(layers.map(layer => layer.pos), base?.pos, '0% 0%'));
        el.style.setProperty('--ny-frost-size', list(layers.map(layer => `min(${layer.share}%, ${layer.width}px) ${layer.height}px`), base?.size, 'auto'));
        el.style.setProperty('--ny-frost-repeat', list(layers.map(() => 'no-repeat'), base?.repeat, 'no-repeat'));
    }

    function frost(el) {
        fitted.set(el, layersFor(el));
        own.set(el, readOwnLayers(el));
        paint(el);
        el.classList.add('ny-frosted');
    }

    /* A theme switch changes the frost's color and may change the panel's own gradient. */
    function repaint(el) {
        el.classList.remove('ny-frosted');
        own.set(el, readOwnLayers(el));
        paint(el);
        el.classList.add('ny-frosted');
    }

    function scan() {
        timer = 0;
        idle = 0;
        // Stopped while the scan waited for an idle moment: the page stays clear.
        if (!observer || !document.body) return;
        plainCursor = getComputedStyle(document.body).cursor;
        // Content arrives and changes inside panels already frosted: fit them again.
        document.body.querySelectorAll('.ny-frosted').forEach(paint);
        for (const el of document.body.querySelectorAll('div, section, article, aside, form, header, footer, main, li, dialog, details, fieldset')) {
            if (isPanel(el)) frost(el);
        }
    }

    function schedule(delay = 500) {
        if (timer || idle) return;
        timer = setTimeout(() => {
            timer = 0;
            if (g.requestIdleCallback) idle = g.requestIdleCallback(scan, { timeout: 1000 });
            else scan();
        }, delay);
    }

    function clear(el) {
        el.classList.remove('ny-frosted');
        delete el.dataset.nyFrost;
        ['--ny-frost-img', '--ny-frost-pos', '--ny-frost-size', '--ny-frost-repeat'].forEach(name => el.style.removeProperty(name));
    }

    g.NyFrost = {
        start() {
            if (observer) return;
            schedule(0);
            // Pages render their panels late and replace them: look again after changes.
            // The season's own moving parts (the sign's clock, the logo's clap) change all the
            // time and never make a new panel: they are not a reason to look again.
            observer = new MutationObserver(records => {
                if (records.some(record => !record.target.closest?.(SKIP + ', .season-logo')
                    && !(record.type === 'attributes' && record.target.classList?.contains('ny-frosted')))) schedule();
            });
            observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] });
            let theme = themeName();
            themeObserver = new MutationObserver(() => {
                if (themeName() === theme) return;
                theme = themeName();
                document.querySelectorAll('.ny-frosted').forEach(repaint);
                schedule();
            });
            themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
        },
        stop() {
            observer?.disconnect();
            themeObserver?.disconnect();
            observer = themeObserver = null;
            clearTimeout(timer);
            if (idle) g.cancelIdleCallback?.(idle);
            timer = idle = 0;
            document.querySelectorAll('.ny-frosted').forEach(clear);
        }
    };
})(window);
