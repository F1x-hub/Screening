// jsdom has neither popovers nor invoker commands. This gives a test window what the ⋮ menus use
// of them: `showPopover()`/`hidePopover()` with `beforetoggle` and `toggle`, one open menu at a time,
// Escape and a press elsewhere, the focus going in and back, and `commandForElement` on a button.
// Moving between the items with the arrows (`focusgroup`) belongs to the browser specs.

const isOpen = element => Boolean(element?.hasAttribute('data-test-open'));

function installPopovers(window) {
    const { document } = window;
    const commands = new WeakMap();
    const changed = new Set();
    let open = null;
    let before = null;

    const announce = (element, newState) => {
        const event = new window.Event('beforetoggle', { cancelable: newState === 'open' });
        element.dispatchEvent(Object.assign(event, { newState, oldState: newState === 'open' ? 'closed' : 'open' }));
        // `toggle` comes later, one for everything that changed meanwhile.
        if (changed.has(element)) return;
        changed.add(element);
        setTimeout(() => {
            changed.delete(element);
            element.dispatchEvent(Object.assign(new window.Event('toggle'), { newState: isOpen(element) ? 'open' : 'closed' }));
        });
    };
    const hide = (element, returnFocus = true) => {
        if (!isOpen(element)) return;
        announce(element, 'closed');
        const focused = element.contains(document.activeElement) ? document.activeElement : null;
        element.removeAttribute('data-test-open');
        open = null;
        focused?.blur();
        if (focused && returnFocus) before?.focus();
    };

    Object.defineProperty(window.HTMLElement.prototype, 'popover', {
        configurable: true,
        get() { return this.getAttribute('popover'); },
        set(value) { this.setAttribute('popover', value); }
    });
    window.HTMLElement.prototype.showPopover = function showPopover() {
        if (isOpen(this)) return;
        hide(open, false);
        announce(this, 'open');
        this.setAttribute('data-test-open', '');
        open = this;
        before = document.activeElement;
        this.querySelector('[autofocus]')?.focus();
    };
    window.HTMLElement.prototype.hidePopover = function hidePopover() { hide(this); };

    for (const name of ['commandForElement', 'command']) {
        Object.defineProperty(window.HTMLButtonElement.prototype, name, {
            configurable: true,
            get() { return commands.get(this)?.[name] ?? null; },
            set(value) { commands.set(this, { ...commands.get(this), [name]: value }); }
        });
    }

    // At the window a listener runs after those of the page, as the browser's own answer does.
    window.addEventListener('click', event => {
        const button = event.target.closest?.('button');
        const menu = button?.commandForElement;
        if (!menu || event.defaultPrevented || button.command !== 'toggle-popover') return;
        if (isOpen(menu)) hide(menu);
        else menu.showPopover();
    });
    window.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !event.defaultPrevented) hide(open);
    });
    window.addEventListener('pointerdown', event => {
        if (open && !open.contains(event.target) && event.target.closest?.('button')?.commandForElement !== open) hide(open, false);
    });
}

module.exports = { installPopovers, isOpen };
