// jsdom knows <dialog> only as an element with `open`. This gives a test window what the pages use of a
// modal one: `showModal()` and `close()` with the focus going in and back, Escape, and the `close` event,
// which comes later. Keeping Tab inside, `closedby` and the page under it belong to the browser checks.

// The real timer: a test may put a clock of its own in place later.
const later = setTimeout;

function installDialogs(window) {
    const { document } = window;
    const opened = [];

    window.HTMLDialogElement.prototype.showModal = function showModal() {
        opened.push({ dialog: this, before: document.activeElement });
        this.open = true;
        (this.querySelector('[autofocus]') ?? this.querySelector('button, input, select, textarea, a[href], [tabindex]'))?.focus();
    };
    window.HTMLDialogElement.prototype.close = function close() {
        if (!this.open) return;
        this.open = false;
        const [last] = opened.splice(opened.findIndex(({ dialog }) => dialog === this), 1);
        last?.before?.focus();
        later(() => this.dispatchEvent(new window.Event('close')));
    };
    window.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !event.defaultPrevented) opened.at(-1)?.dialog.close();
    });
}

module.exports = { installDialogs };
