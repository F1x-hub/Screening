// The two plain pieces of interface Popcorn has: his menu (games, tricks, hats, friendship) and the panel of a game.
import { glyphCells } from './mascotArt.js';
import { hatCells, ballCells, HEART } from './mascotProps.js';
import { paintCells } from './mascotStage.js';
import { LEVELS } from './mascotFriend.js';
import { TRICKS } from './mascotMoves.js';
import { intl } from '../utils/intl.js';

const node = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
};
const KERNEL = glyphCells(['..KK...', '.KKKKK.', 'KKKKKKk', 'KKkKKkk', '.kKKkk.', '..kk...']);
const PEEP = glyphCells(['..KKKK..', '.KKKKKk.', 'KKKKKKKk', 'SsSssSsS', 'SEESSEES', 'SEESSEES']);
const NOTE = glyphCells(['...Y...', '...Y...', 'YYYYYYY', '.YYYYy.', '..YYy..', '.YYyYy.', '.Y...y.']);
const ICONS = { ball: [ballCells(0.3), 6, 6], catch: [KERNEL, 6, 9], seek: [PEEP, 6, 9], trick: [NOTE, 6, 10] };

export function createUi({ stage, body, world, friend, life, games, opt, i18n, wake, over }) {
    const { M } = body,
        U = {};
    const say = (key, values) => i18n.get('mascot.' + key, values);
    U.say = say;
    U.seconds = (ms, digits = 1) =>
        say('seconds', {
            n: intl('NumberFormat', i18n.localeTag, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(
                ms / 1000
            )
        });

    // ---------- the panel of a game ----------
    const hud = node('section', 'mascot-hud popover-surface');
    hud.hidden = true;
    const line = node('div', 'mascot-hud__line'),
        title = node('strong', 'mascot-hud__title'),
        values = node('dl', 'mascot-hud__values'),
        acts = node('div', 'mascot-hud__actions'),
        hint = node('p', 'mascot-hud__hint');
    const again = node('button', 'btn btn-sm'),
        stop = node('button', 'btn btn-sm');
    again.type = stop.type = 'button';
    acts.append(again, stop);
    line.append(title, values, acts);
    hud.append(line, hint);
    document.body.appendChild(hud);
    let data = null,
        cells = [];
    again.onclick = () => data?.again?.();
    stop.onclick = () => data?.stop?.();
    /** { title, values: [[name, value]], hint, stop, again } or null. Only the text that changed is written. */
    U.hud = d => {
        data = d;
        if (!d) {
            hud.hidden = true;
            return;
        }
        if (title.textContent !== d.title) title.textContent = d.title;
        const names = d.values.map(v => v[0]).join('|');
        if (values.dataset.names !== names) {
            values.dataset.names = names;
            values.replaceChildren();
            cells = d.values.map(([name]) => {
                const box = node('div'),
                    dd = node('dd');
                box.append(node('dt', '', name), dd);
                values.append(box);
                return dd;
            });
        }
        d.values.forEach(([, v], i) => {
            if (cells[i].textContent !== String(v)) cells[i].textContent = v;
        });
        hint.hidden = !d.hint;
        if (d.hint && hint.textContent !== d.hint) hint.textContent = d.hint;
        const over = !!d.again;
        if (hud.hidden || again.hidden === over) {
            hud.setAttribute('aria-label', say('game'));
            again.textContent = say('again');
            stop.textContent = say(over ? 'close' : 'stop');
            again.hidden = !over;
            hud.hidden = false;
        }
    };
    U.hudOpen = () => !hud.hidden;
    /** Points fly up from where they were earned. */
    U.plus = (text, x, y, gold = false) => {
        stage.particles.push({ type: 'text', text, gold, x, y, vx: 0, vy: -62, t: 0, life: 950, fade: 600 });
        wake();
    };

    // ---------- his menu ----------
    const menu = node('div', 'mascot-menu popover-surface');
    menu.popover = 'auto';
    menu.setAttribute('role', 'dialog');
    document.body.appendChild(menu);
    const icon = ([art, ox, oy, w = 13, h = 13], size) => {
        const c = node('canvas', 'mascot-menu__icon');
        c.setAttribute('aria-hidden', 'true');
        paintCells(c, art, size, stage.colour, [ox, oy, w, h]);
        return c;
    };
    function row(art, label, note, run) {
        const b = node('button', 'mascot-menu__item');
        b.type = 'button';
        b.append(icon(art, 1.5), node('span', 'mascot-menu__label', label));
        if (note) b.append(node('span', 'mascot-menu__note', note));
        b.onclick = () => {
            U.closeMenu();
            run();
        };
        return b;
    }
    const hatName = id => (id ? say('hat.' + id) : '');
    function build() {
        friend.sync();
        menu.setAttribute('aria-label', say('name'));
        const level = friend.level,
            best = friend.best,
            last = level >= LEVELS.length,
            next = friend.opened(level + 1),
            prize = next.hats[0] ? 'next_hat' : next.tricks[0] ? 'next_trick' : 'next_level';
        const head = node('div', 'mascot-menu__head'),
            bar = node('div', 'mascot-menu__bar'),
            fill = node('span');
        fill.style.width = Math.round(friend.progress * 100) + '%';
        bar.append(fill);
        bar.setAttribute('role', 'progressbar');
        bar.setAttribute('aria-label', say('friendship'));
        bar.setAttribute('aria-valuenow', Math.round(friend.progress * 100));
        const name = node('div', 'mascot-menu__name');
        name.append(
            node('strong', '', say('name')),
            icon([HEART, 3, 6, 7, 7], 2),
            node('span', '', say('level', { level, all: LEVELS.length }))
        );
        head.append(
            name,
            bar,
            node('p', '', last ? say('all_open') : say(prize, { level: level + 1, hat: hatName(next.hats[0]) }))
        );
        const play = node('div', 'mascot-menu__group');
        play.append(
            row(ICONS.ball, say('ball'), '', () => games.start('ball')),
            row(ICONS.catch, say('catch'), best.catch ? say('best_is', { best: best.catch }) : '', () => games.start('catch')),
            row(ICONS.seek, say('seek'), best.seek ? say('best_is', { best: U.seconds(best.seek) }) : '', () =>
                games.start('seek')
            ),
            row(ICONS.trick, say('trick'), say('count', { some: friend.tricks.length, all: TRICKS.length }), () => life.trick())
        );
        const hats = node('div', 'mascot-menu__hats');
        hats.setAttribute('role', 'group');
        hats.setAttribute('aria-label', say('hats'));
        for (const h of friend.hats) {
            const b = node('button', 'mascot-menu__hat'),
                c = node('canvas');
            b.type = 'button';
            c.setAttribute('aria-hidden', 'true');
            const art = hatCells(h.id),
                top = Math.min(...art.map(p => p[1])),
                low = Math.max(...art.map(p => p[1]));
            paintCells(c, art, 1.5, h.open ? stage.colour : () => (stage.light ? '#c4c4ca' : '#3a3a41'), [
                9,
                6 - Math.round((top + low) / 2),
                19,
                13
            ]);
            b.append(c);
            const label = h.open ? hatName(h.id) : say('hat_locked', { hat: hatName(h.id), level: h.level });
            b.title = label;
            b.setAttribute('aria-label', label);
            b.setAttribute('aria-pressed', friend.hat === h.id);
            b.disabled = !h.open;
            b.onclick = () => {
                friend.wear(friend.hat === h.id ? null : h.id);
                body.puff(5);
                for (const o of hats.children) o.setAttribute('aria-pressed', o === b && friend.hat === h.id);
                wake();
            };
            hats.append(b);
        }
        const foot = node('div', 'mascot-menu__group'),
            out = life.staying || opt.calm;
        if (!opt.calm)
            foot.append(
                row(
                    [
                        glyphCells(
                            out
                                ? ['....Y....', '...YYY...', '..YYYYY..', '....Y....', '....Y....', '....Y....']
                                : ['....W....', '...WWW...', '..WWWWW..', '.WWWWWWW.', '..WWEWW..', '..WWEWW..']
                        ),
                        6,
                        10
                    ],
                    say(out ? 'go_out' : 'go_home'),
                    '',
                    () => life.stay(!out)
                )
            );
        menu.replaceChildren(head, play, hats, foot);
    }
    const isOpen = () => menu.matches(':popover-open');
    U.menuOpen = isOpen;
    U.closeMenu = () => {
        if (isOpen()) menu.hidePopover();
    };
    U.openMenu = () => {
        U.more(false);
        if (isOpen()) return;
        build();
        menu.showPopover();
        life.menu(isOpen);
        const w = menu.offsetWidth,
            h = menu.offsetHeight,
            half = body.half() + 10,
            bar = body.isOn('bar'),
            right = M.x + half + w < world.width - 8;
        const x = bar ? Math.min(M.x - body.half(), world.width - w - 8) : right ? M.x + half : Math.max(8, M.x - half - w),
            y = bar ? world.bar + 8 : Math.max(world.bar + 8, Math.min(M.y - h + 8, world.height - h - 8));
        menu.style.left = Math.max(8, x) + 'px';
        menu.style.top = y + 'px';
        wake();
    };
    menu.addEventListener('toggle', e => {
        if (e.newState === 'open') menu.querySelector('button')?.focus({ focusVisible: false });
        else wake();
    });
    // The arrows walk over the buttons, as in every menu of the extension.
    menu.addEventListener('keydown', e => {
        const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const all = [...menu.querySelectorAll('button:not(:disabled)')];
        all[(all.indexOf(document.activeElement) + step + all.length) % all.length]?.focus();
    });

    // The button that opens it, beside him while the pointer is on him.
    const more = node('button', 'mascot-more icon-btn icon-btn--sm');
    more.type = 'button';
    more.hidden = true;
    more.tabIndex = -1;
    more.innerHTML =
        '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="2" y="7" width="2.5" height="2.5"/><rect x="6.75" y="7" width="2.5" height="2.5"/><rect x="11.5" y="7" width="2.5" height="2.5"/></svg>';
    more.onclick = U.openMenu;
    more.onpointerenter = () => over(true);
    more.onpointerleave = () => over(false);
    document.body.appendChild(more);
    let wait = 0;
    U.more = show => {
        clearTimeout(wait);
        if (!show) {
            more.hidden = true;
            return;
        }
        if (more.hidden)
            wait = setTimeout(() => {
                if (!isOpen() && M.on) {
                    more.title = say('menu');
                    more.setAttribute('aria-label', more.title);
                    more.hidden = false;
                    U.step();
                }
            }, 380);
    };
    /** The button goes with him. */
    U.step = () => {
        if (more.hidden) return;
        const bar = body.isOn('bar'),
            x = bar ? M.x - 16 : Math.min(world.width - 40, M.x + body.half() + 2),
            y = bar ? world.bar + 5 : M.y - body.tall() - 6;
        more.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    };
    U.hide = () => {
        U.more(false);
        U.closeMenu();
        hud.hidden = true;
    };
    U.destroy = () => {
        for (const e of [hud, menu, more]) e.remove();
    };
    return U;
}
