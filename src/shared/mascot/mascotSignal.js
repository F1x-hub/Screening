/**
 * Tells Popcorn, the mascot, what has happened (the types: Mascot.js). Nobody hears it while he is
 * switched off, and there is no page to tell in a worker or a test.
 */
export function tellMascot(type, data = {}) {
    // The document's own window builds the event: under jsdom the global CustomEvent is Node's, not the page's.
    const View = globalThis.document?.defaultView;
    if (View) document.dispatchEvent(new View.CustomEvent('mascot:signal', { detail: { type, ...data } }));
}
