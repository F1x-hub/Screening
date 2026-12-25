(function (global) {
    'use strict';
    const CHEVRON = '<svg data-icon="CHEVRON_RIGHT" class="player-settings-menu__chevron" aria-hidden="true" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7.5 5L12.5 10L7.5 15"/></svg>';
    const BACK = '<svg data-icon="CHEVRON_LEFT" aria-hidden="true" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12.5 5L7.5 10L12.5 15"/></svg>';
    const CHECK = '<span class="player-settings-menu__option-label"></span><span class="player-settings-menu__check" aria-hidden="true"><svg data-icon="CHECK" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 10.6L8 14.6L16 5.4"/></svg></span>';

    /**
     * «Тишина» settings: one panel, sections on the left with their current value, the chosen
     * section's choices on the right. Nothing nests: a choice applies at once and the left
     * column shows it. `layout(menu)` builds the two columns once; without it the menu keeps the
     * older one-column view (a list, then a submenu with «Back»).
     */
    function layout(menu) {
        const doc = menu.ownerDocument;
        let cats = menu.querySelector(':scope > .player-settings-menu__cats');
        let pane = menu.querySelector(':scope > .player-settings-menu__pane');
        if (!cats || !pane) {
            menu.replaceChildren();
            cats = doc.createElement('div');
            cats.className = 'player-settings-menu__cats';
            cats.setAttribute('role', 'tablist');
            cats.setAttribute('aria-orientation', 'vertical');
            pane = doc.createElement('div');
            pane.className = 'player-settings-menu__pane';
            pane.setAttribute('role', 'tabpanel');
            menu.append(cats, pane);
            menu.classList.add('player-settings-menu--split');
        }
        return { cats, pane };
    }
    const paneOf = menu => menu.querySelector(':scope > .player-settings-menu__pane');

    /** A section (or, in the one-column menu, an entry): its name, its current value. */
    function createItem(doc, label, value, icon) {
        const item = doc.createElement('button');
        item.type = 'button'; item.className = 'player-settings-menu__item'; item.setAttribute('role', 'menuitem');
        if (icon) {
            const mark = doc.createElement('span');
            mark.className = 'player-settings-menu__icon';
            mark.setAttribute('aria-hidden', 'true');
            mark.innerHTML = icon;
            item.appendChild(mark);
            item.classList.add('player-settings-menu__item--section');
            item.setAttribute('role', 'tab');
        }
        const title = doc.createElement('span'); title.className = 'player-settings-menu__label'; title.textContent = label;
        const detail = doc.createElement('span'); detail.className = 'player-settings-menu__value'; detail.textContent = value ?? '';
        item.append(title, detail);
        if (!icon) item.insertAdjacentHTML('beforeend', CHEVRON);
        return item;
    }

    /** Marks the open section in the left column. */
    function select(menu, item) {
        for (const node of menu.querySelectorAll('.player-settings-menu__item--section')) {
            const on = node === item;
            node.setAttribute('aria-selected', String(on));
            node.classList.toggle('is-current', on);
            node.tabIndex = on ? 0 : -1;
        }
    }

    function renderSubmenu({ menu, title, items, onBack, backLabel }) {
        const doc = menu.ownerDocument;
        const pane = paneOf(menu);
        const host = pane || menu;
        const held = Boolean(pane?.contains(doc.activeElement));
        host.replaceChildren();
        let header;
        if (pane) {
            header = doc.createElement('div');
            header.className = 'player-settings-menu__heading';
            header.textContent = title;
            host.appendChild(header);
        } else {
            header = doc.createElement('button'); header.type = 'button'; header.className = 'player-settings-menu__back';
            header.innerHTML = BACK;
            const text = doc.createElement('span'); text.textContent = title; header.appendChild(text);
            header.setAttribute('aria-label', backLabel);
            header.onclick = event => { event.stopPropagation(); onBack(); menu.querySelector('button')?.focus(); };
            host.appendChild(header);
        }
        const list = doc.createElement('div'); list.className = 'player-settings-menu__list'; list.setAttribute('role', 'menu');
        for (const item of items) {
            const option = doc.createElement('button'); option.type = 'button'; option.className = 'player-settings-menu__option';
            option.setAttribute('role', 'menuitemradio'); option.setAttribute('aria-checked', String(!!item.isActive));
            option.innerHTML = CHECK; option.querySelector('.player-settings-menu__option-label').textContent = item.label;
            appendMeta(option, item);
            if (item.isActive) option.classList.add('is-active');
            option.onclick = event => {
                event.stopPropagation();
                item.action();
                if (item.refreshFn) item.refreshFn();
                // The left column shows the new value.
                if (pane) menu.dispatchEvent(new CustomEvent('player-settings-change'));
            };
            list.appendChild(option);
        }
        host.appendChild(list);
        // In the two-column panel a click on a section keeps focus on that section, and choices
        // redrawn under the focus keep it: lost, the arrows and Escape would go to the page.
        if (!pane) (list.querySelector('[aria-checked="true"]') || header).focus();
        else if (held) (list.querySelector('[aria-checked="true"]') || list.querySelector('button'))?.focus();
    }
    /**
     * The right side of a choice: grey text (a source's «до 1080p») and a 0–4 signal of four
     * bars. Either is left out when the item has none.
     */
    function appendMeta(option, { meta, signal }) {
        const hasText = typeof meta === 'string' && meta.length > 0;
        const hasSignal = Number.isInteger(signal) && signal >= 0 && signal <= 4;
        if (!hasText && !hasSignal) return;
        const doc = option.ownerDocument;
        const box = doc.createElement('span');
        box.className = 'player-settings-menu__meta';
        if (hasText) {
            const text = doc.createElement('span');
            text.textContent = meta;
            box.appendChild(text);
        }
        if (hasSignal) {
            const bars = doc.createElement('span');
            bars.className = 'player-settings-menu__signal';
            bars.setAttribute('aria-hidden', 'true');
            for (let index = 1; index <= 4; index += 1) {
                const bar = doc.createElement('i');
                if (index <= signal) bar.className = 'is-on';
                bars.appendChild(bar);
            }
            box.appendChild(bars);
        }
        option.appendChild(box);
    }

    /**
     * The switch along the panel's bottom («Запомнить выбор для этого сериала»).
     * `null` removes it. `onToggle(next)` gets the state the viewer asked for.
     */
    function setFooterSwitch(menu, options) {
        let foot = menu.querySelector(':scope > .player-settings-menu__foot');
        if (!options) { foot?.remove(); menu.classList.remove('player-settings-menu--with-foot'); return; }
        const doc = menu.ownerDocument;
        if (!foot) {
            foot = doc.createElement('button');
            foot.type = 'button';
            foot.className = 'player-settings-menu__foot';
            foot.setAttribute('role', 'switch');
            const text = doc.createElement('span');
            text.className = 'player-settings-menu__foot-label';
            const knob = doc.createElement('span');
            knob.className = 'player-settings-menu__switch';
            knob.setAttribute('aria-hidden', 'true');
            foot.append(text, knob);
            menu.appendChild(foot);
        }
        menu.classList.add('player-settings-menu--with-foot');
        foot.querySelector('.player-settings-menu__foot-label').textContent = options.label;
        foot.setAttribute('aria-checked', String(Boolean(options.checked)));
        foot.onclick = event => {
            event.stopPropagation();
            const next = foot.getAttribute('aria-checked') !== 'true';
            foot.setAttribute('aria-checked', String(next));
            options.onToggle(next);
        };
    }

    /** A line under the sections that closes the menu and opens something else: the list of keys, the diagnostics. */
    function appendAction(menu, action, { label, onOpen }) {
        menu.querySelector(`[data-action="${action}"]`)?.remove();
        const item = createItem(menu.ownerDocument, label, '');
        item.dataset.action = action;
        item.classList.add('player-settings-menu__action');
        item.querySelector('svg')?.remove();
        item.onclick = event => {
            event.stopPropagation();
            menu.style.display = 'none';
            // Restore focus to the gear before a dialog captures its opener.
            menu.parentElement?.querySelector('.player-settings-button')?.focus();
            onOpen();
        };
        (menu.querySelector(':scope > .player-settings-menu__cats') || menu).appendChild(item);
    }
    global.PlayerSettingsMenu = Object.freeze({ layout, createItem, select, renderSubmenu, appendAction, paneOf, setFooterSwitch });
})(typeof window === 'undefined' ? globalThis : window);
