// PressService: every control sinks under the pointer and comes back, a card is pressed through its
// stretched link, a switch that was turned on pops, and a click let go beside a shrunk control counts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
const { install, pop } = require('../src/shared/services/PressService.js');

function open(markup, { still = false } = {}) {
    const { window } = new JSDOM(`<!DOCTYPE html><body>${markup}</body>`, { pretendToBeVisual: true });
    const find = selector => window.document.querySelector(selector);
    window.matchMedia = () => ({ matches: still });
    const moves = [];
    window.Element.prototype.animate = function (frames, options) {
        const move = {
            node: this, frames, options, playState: 'running', cancelled: false,
            cancel() { this.cancelled = true; },
            finish() { this.playState = 'finished'; this.onfinish?.(); }
        };
        moves.push(move);
        return move;
    };
    window.Element.prototype.getAnimations = function () {
        return moves.filter(move => move.node === this && !move.cancelled).map(({ options }) => ({ id: options.id }));
    };
    // 200×40 at 100, 100 unless told otherwise; a pressed control is 4px narrower on each side.
    const sizes = new Map();
    window.Element.prototype.getBoundingClientRect = function () {
        const [width, height] = sizes.get(this) || [200, 40];
        const inset = moves.some(move => move.node === this && !move.cancelled && move.options.fill === 'forwards') ? 4 : 0;
        return { left: 100 + inset, top: 100, right: 100 + width - inset, bottom: 100 + height, width: width - 2 * inset, height };
    };
    install(window);
    const send = (type, target, { x = 200, y = 120, ...rest } = {}) => {
        const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0, detail: 1, ...rest });
        Object.defineProperty(event, 'isPrimary', { value: true });
        target.dispatchEvent(event);
        return event;
    };
    const frame = () => new Promise(resolve => window.requestAnimationFrame(() => resolve()));
    return { window, find, moves, sizes, send, frame };
}

(async () => {
    // Down at once, back after the release; a tap shorter than the way down shows all of it.
    {
        const { find, moves, send } = open('<button><svg></svg>Смотреть</button>');
        send('pointerdown', find('svg'));
        assert.equal(moves.length, 1);
        assert.equal(moves[0].node, find('button'));
        assert.deepEqual({ ...moves[0].frames }, { scale: 0.97, opacity: 0.85 }, '6px of 200');
        assert.equal(moves[0].options.fill, 'forwards');
        send('pointerup', find('svg'));
        assert.equal(moves.length, 1, 'still on its way down');
        moves[0].finish();
        assert.equal(moves.length, 2);
        assert.equal(moves[1].frames[0].scale, 0.97);
        assert.equal(moves[0].cancelled, true);

        send('pointerdown', find('button'));
        moves[2].finish();
        send('pointerup', find('button'));
        assert.equal(moves.length, 4, 'a held press comes back as soon as it is let go');
    }

    // Small things sink by 4 %, lively ones by 8 %, cards by no more than 6px and without dimming.
    {
        const { find, moves, sizes, send } = open(`<button id="small"></button><button id="heart" data-press="lively"></button>
            <article style="position: relative"><a href="#film" class="mc-title-link">Дюна</a></article>`);
        sizes.set(find('#small'), [40, 40]);
        sizes.set(find('#heart'), [40, 40]);
        sizes.set(find('article'), [180, 300]);
        Object.defineProperty(find('a'), 'offsetParent', { value: find('article') });
        for (const selector of ['#small', '#heart', 'a']) {
            send('pointerdown', find(selector));
            moves.at(-1).finish();
            send('pointerup', find(selector));
        }
        const [small, , heart, , card] = moves;
        assert.equal(small.frames.scale, 0.96);
        assert.equal(heart.frames.scale, 0.92);
        assert.ok(moves[3].options.duration > moves[1].options.duration, 'the lively one springs back');
        assert.equal(card.node, find('article'), 'the card, not its title');
        assert.deepEqual({ ...card.frames }, { scale: 0.98, opacity: 1 });
    }

    // Not a press: another button, a disabled control, an own answer, a plain text.
    {
        const { find, moves, send } = open(`<button id="off" disabled></button><button id="busy" aria-disabled="true"></button>
            <div data-press="off"><button id="square"></button></div><p>текст</p><button id="right"></button>`);
        for (const selector of ['#off', '#busy', '#square', 'p']) send('pointerdown', find(selector));
        send('pointerdown', find('#right'), { button: 2 });
        assert.equal(moves.length, 0);
    }

    // A drag that takes the pointer lets the control go.
    {
        const { window, find, moves, send } = open('<button></button>');
        send('pointerdown', find('button'));
        moves[0].finish();
        window.document.body.dispatchEvent(new window.Event('gotpointercapture', { bubbles: true }));
        assert.equal(moves.length, 2);
        send('pointerup', find('button'));
        assert.equal(moves.length, 2);
    }

    // Reduced motion: only the dimming, at once.
    {
        const { find, moves, send } = open('<button aria-pressed="false"><svg></svg></button>', { still: true });
        send('pointerdown', find('button'));
        assert.deepEqual({ ...moves[0].frames }, { scale: 1, opacity: 0.85 });
        assert.equal(moves[0].options.duration, 0);
        pop(find('svg'));
        assert.equal(moves.length, 1);
    }

    // Let go in the ring the shrunk control has left: the click is the control's, modifiers included, and not the parent's.
    {
        const { window, find, send } = open('<div><button>Ещё</button></div>');
        const clicks = [];
        window.document.addEventListener('click', event => clicks.push([event.target.localName, event.ctrlKey]));
        const pressAt = x => {
            send('pointerdown', find('button'), { x });
            const target = x < 104 ? find('div') : find('button');
            send('pointerup', target, { x });
            send('click', target, { x, ctrlKey: true });
        };
        pressAt(102);
        assert.deepEqual(clicks, [['button', true]]);
        pressAt(150);
        assert.deepEqual(clicks, [['button', true], ['button', true]], 'a click inside is given once');
        send('pointerdown', find('button'));
        send('pointerup', find('div'), { x: 40 });
        send('click', find('div'), { x: 40 });
        assert.deepEqual(clicks.at(-1), ['div', false], 'let go away from the control: it is not pressed');
    }

    // The icon of a switch pops when a click turns it on, not when it turns it off or the keyboard does.
    {
        const { find, moves, send, frame } = open('<button aria-pressed="false" data-press="lively"><svg></svg></button>');
        const button = find('button');
        button.addEventListener('click', () => button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true')));
        send('click', button);
        await frame();
        assert.equal(moves.length, 1);
        assert.equal(moves[0].node, find('svg'));
        send('click', button);
        await frame();
        send('click', button, { detail: 0 });
        await frame();
        assert.equal(button.getAttribute('aria-pressed'), 'true');
        assert.equal(moves.length, 1);
    }

    // The mark of a switch is its last icon; a page that makes it pop itself is not doubled, and a switch
    // that the page drew anew is found under the pointer.
    {
        const markup = isOn => `<button data-action="mark" aria-pressed="${isOn}"><svg class="icon"></svg>${isOn ? '<svg class="check"></svg>' : ''}</button>`;
        const { window, find, moves, send, frame } = open(`<div>${markup(false)}</div>`);
        window.document.elementFromPoint = () => find('button');
        find('div').addEventListener('click', () => { find('div').innerHTML = markup(true); });
        send('click', find('button'));
        await frame();
        assert.deepEqual(moves.map(({ node }) => node), [find('.check')]);

        find('div').innerHTML = markup(false);
        find('div').addEventListener('click', () => pop(find('.check'), { delay: 32 }));
        moves.length = 0;
        send('click', find('button'));
        await frame();
        assert.deepEqual(moves.map(({ options }) => options.delay), [32]);
    }

    // Every page with the shared cursor and drag scripts has this one after them.
    {
        const pages = fs.readdirSync(path.join(root, 'src'), { recursive: true }).filter(name => name.endsWith('.html'))
            .map(name => [name, fs.readFileSync(path.join(root, 'src', name), 'utf8')]).filter(([, html]) => html.includes('CursorService.js'));
        assert.ok(pages.length >= 20);
        for (const [name, html] of pages) {
            assert.match(html, /DragScrollService\.js"><\/script>\r?\n\s*<script src="[^"]*\/PressService\.js"><\/script>/, name);
        }
    }

    console.log('pressService: sinking, coming back, cards, drags, reduced motion, clicks at the edge and switches pass.');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
