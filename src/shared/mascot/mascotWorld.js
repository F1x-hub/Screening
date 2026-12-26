// What Popcorn knows of the page: the bar he lives in, the floor (the lower edge of the window), the cards he can stand
// on or hide behind, and the controls he must not stand in front of.
export function createWorld({ header, logo, menu, perches }) {
    // cramped: the sections of the bar leave him no room.
    const WLD = { width: 0, height: 0, zone: [0, 0], home: 0, bar: 52, floor: 600, cramped: false };
    const CONTROL =
        'a, button, input, select, textarea, label, summary, video, [role="button"], [role="slider"], [contenteditable="true"]';

    /** half: half his width in the bar, in px. */
    WLD.measure = half => {
        const h = header.getBoundingClientRect(),
            l = logo.getBoundingClientRect(),
            m = menu?.getBoundingClientRect();
        // Without the scrollbar: he does not walk under it.
        ({ clientWidth: WLD.width, clientHeight: WLD.height } = document.documentElement);
        WLD.bar = h.bottom - 1;
        WLD.floor = WLD.height - 4;
        // 8 px from the logo itself: its link is 5 px wider on every side, the area that answers a press.
        WLD.zone = [l.right + 3 + half, (m?.width ? m.left : l.right + half * 2 + 30) - 8 - half];
        WLD.home = WLD.zone[0] + 4;
        WLD.cramped = WLD.zone[1] < WLD.home;
        if (WLD.cramped) WLD.zone[1] = WLD.home;
    };

    // What the page shows at a point, not counting Popcorn and his things.
    const seen = (x, y) => document.elementsFromPoint(x, y).find(e => !e.closest('body > [class^="mascot-"]'));
    const inside = r => r.width >= 90 && r.height >= 50 && r.right > 40 && r.left < WLD.width - 40;
    /** The top edges he can stand on now, each { el, rect, from, to }: visible, clear of the bar, with room over them. */
    WLD.ledges = (half, tall) => {
        const out = [];
        for (const el of document.querySelectorAll(perches)) {
            const rect = el.getBoundingClientRect();
            if (!inside(rect) || rect.top < WLD.bar + tall * 0.8 || rect.top > WLD.floor - 24) continue;
            const from = Math.max(rect.left + half * 0.7, half + 4),
                to = Math.min(rect.right - half * 0.7, WLD.width - half - 4);
            if (to < from) continue;
            // The edge must be the one on screen: not under a dialog, not cut by the row it scrolls in.
            const top = seen((from + to) / 2, rect.top + 3);
            if (!top || !(el === top || el.contains(top))) continue;
            out.push({ el, rect, from, to });
        }
        return out;
    };
    /** Edges to peep out from: { el, side, at, x, y }, for a figure of the given half width and height. */
    WLD.hideouts = (half, tall) => {
        const out = [];
        for (const el of document.querySelectorAll(perches)) {
            const r = el.getBoundingClientRect();
            if (!inside(r) || r.bottom < WLD.bar + 60 || r.top > WLD.height - 30) continue;
            const mid = seen(
                Math.min(WLD.width - 2, Math.max(1, (r.left + r.right) / 2)),
                Math.min(WLD.height - 2, Math.max(WLD.bar + 4, (r.top + r.bottom) / 2))
            );
            if (!mid || !(el === mid || el.contains(mid))) continue;
            if (r.top > WLD.bar + tall)
                for (const u of [0.25, 0.5, 0.75]) {
                    const x = r.left + r.width * u;
                    if (x > half && x < WLD.width - half) out.push({ el, side: 'top', u });
                }
            const y = Math.min(WLD.height - 12, Math.max(WLD.bar + tall + 8, r.top + r.height * 0.6)),
                v = (y - r.top) / r.height;
            if (y < r.bottom - 4 && y - tall > r.top) {
                if (r.left > half * 1.4) out.push({ el, side: 'left', u: v });
                if (r.right < WLD.width - half * 1.4) out.push({ el, side: 'right', u: v });
            }
        }
        for (const u of [0.15, 0.35, 0.6, 0.85]) out.push({ el: null, side: 'top', u });
        return out;
    };
    /** Where a hideout is at this moment (the page may have moved). */
    WLD.hideoutAt = h => {
        const r = h.el
            ? h.el.getBoundingClientRect()
            : { left: 0, right: WLD.width, width: WLD.width, top: WLD.height, height: 1, bottom: WLD.height };
        return h.side === 'top'
            ? { at: r.top, x: r.left + r.width * h.u, y: r.top }
            : { at: h.side === 'left' ? r.left : r.right, x: h.side === 'left' ? r.left : r.right, y: r.top + r.height * h.u };
    };

    /** Does he stand in front of something people press? A poster is big enough to press beside him; a button is not. */
    WLD.inTheWay = (x, y, half, tall) => !!WLD.covered(x, y, half, tall);
    WLD.covered = (x, y, half, tall) => {
        for (const px of [x - half * 0.6, x, x + half * 0.6])
            for (const py of [y - tall * 0.25, y - tall * 0.6, y - tall * 0.92]) {
                const control = seen(px, py)?.closest(CONTROL);
                if (control && control.getBoundingClientRect().height < 110) return control;
            }
        return null;
    };
    /** Is the pointer on the control he covers? */
    WLD.wanted = (control, x, y) => {
        const e = seen(x, y);
        return !!e && (e === control || control.contains(e));
    };
    return WLD;
}
