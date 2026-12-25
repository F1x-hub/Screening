// The two chess screens over a board whose pieces land when the test says so: what a press does while a
// piece is still on its way, when a move leaves for the server, and what happens to one that did not count.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const { window } = new JSDOM('<!doctype html><main id="root"></main>', { url: 'https://extension.test/', pretendToBeVisual: true });
for (const name of ['document', 'Element', 'requestAnimationFrame']) globalThis[name] = window[name];
globalThis.window = window;
globalThis.Utils = require('../src/shared/utils/Utils.js');
const rules = require('../src/shared/games/chess/ChessRules.js');
const { ChessBotView } = await import('../src/pages/chess/ChessBotView.js');
const { ChessOnlineView } = await import('../src/pages/chess/ChessOnlineView.js');

const settled = () => new Promise(resolve => setTimeout(resolve));
const calls = list => Object.assign((...args) => { list.push(args); }, { list });

/** A board that shows every position it gets and lands a piece on `land()`. */
function board() {
    const flights = [];
    return {
        shown: null,
        setPosition(pieces) {
            this.shown = pieces.map(piece => `${piece.color}${piece.type}${piece.square}`).sort().join(' ');
            this.land();
        },
        animateMove: () => new Promise(resolve => flights.push(resolve)),
        land: () => flights.splice(0).forEach(resolve => resolve()),
        flying: () => flights.length,
        setHint() {},
        setView() {},
        dispose() {}
    };
}

function mount(View, options) {
    const view = new View({
        root: document.getElementById('root'),
        rules,
        sounds: null,
        onNavigate() {},
        onToast: calls([]),
        ...options
    });
    view.mountBoard = () => {
        view.board = board();
        view.syncBoard();
        view.refresh();
    };
    return view;
}

const position = moves => rules.ChessGame.fromMoves(moves).pieces().map(piece => `${piece.color}${piece.type}${piece.square}`).sort().join(' ');

// --- Against the computer ---------------------------------------------------------------------------
{
    const store = { saveBotGame() {}, clearBotGame: async () => {}, results: [], async recordResult(level, verdict) { this.results.push(verdict); } };
    const start = playerColor => {
        const view = mount(ChessBotView, { store, level: 6, playerColor });
        const asked = [];
        view.bot = {
            asked,
            request: ({ moves }) => new Promise((resolve, reject) => asked.push({ moves, resolve: uci => resolve({ uci, san: uci }), reject })),
            cancel() { asked.splice(0).forEach(({ reject }) => reject(Object.assign(new Error('cancelled'), { code: 'CANCELLED' }))); },
            dispose() {}
        };
        view.start();
        return view;
    };

    // Taken back while the piece was still on its way: the turn stays with the player.
    let view = start('w');
    let moving = view.submitMove({ from: 'e2', to: 'e4' });
    assert.equal(view.board.flying(), 1);
    view.undo();
    await moving;
    await settled();
    assert.equal(view.bot.asked.length, 0, 'the bot is not asked to move for the player');
    assert.equal(view.thinking, null);
    assert.ok(view.canUserMove());
    assert.equal(view.board.shown, position([]));

    // Taken back while the bot thinks, another move made at once: the answer to the old position is not played.
    moving = view.submitMove({ from: 'e2', to: 'e4' });
    view.board.land();
    await moving;
    const [old] = view.bot.asked;
    view.bot.cancel = () => {};
    view.undo();
    moving = view.submitMove({ from: 'd2', to: 'd4' });
    view.board.land();
    await moving;
    old.resolve('e7e5');
    await settled();
    assert.deepEqual(view.game.uciMoves(), ['d2d4']);
    view.bot.asked.at(-1).resolve('d7d5');
    await settled();
    assert.deepEqual(view.game.uciMoves(), ['d2d4', 'd7d5']);

    // Given up while the bot's piece was moving: one game, one result.
    globalThis.ConfirmDialog = { confirm: async () => true };
    await view.resign();
    view.board.land();
    await settled();
    assert.deepEqual(store.results, ['loss']);
    view.destroy();

    // The bot had the first move: taking back the player's answer gives it back to the bot.
    view = start('b');
    view.bot.asked.shift().resolve('e2e4');
    await settled();
    view.board.land();
    await settled();
    moving = view.submitMove({ from: 'e7', to: 'e5' });
    view.board.land();
    await moving;
    view.undo();
    await settled();
    assert.deepEqual(view.game.uciMoves(), ['e2e4'], 'the player is asked again about the same move');
    assert.ok(view.canUserMove());
    view.destroy();
}

// --- Against a person -----------------------------------------------------------------------------------
{
    const console_ = { warn: console.warn, error: console.error };
    let now = 1_000_000;
    const game = (moves, more = {}) => ({
        status: 'playing', timeControl: '3+2', hostUid: 'me', guestUid: 'friend', whiteUid: 'me', blackUid: 'friend',
        names: { me: 'Я', friend: 'Друг' }, moves, moveCount: moves.length, turnUid: moves.length % 2 ? 'friend' : 'me',
        clock: { whiteMs: 60_000, blackMs: 60_000, turnStartedAtMs: now }, ...more
    });
    const opening = ['e2e4', 'e7e5'];
    const start = async (moves = opening) => {
        const sent = [];
        const reports = [];
        const service = {
            serverNow: () => now,
            subscribeGame(id, next) { service.next = next; return () => {}; },
            move: (id, uci, expected) => new Promise((resolve, reject) => sent.push({ uci, expected, resolve, reject })),
            timeout: id => new Promise((resolve, reject) => reports.push({ id, resolve, reject }))
        };
        const view = mount(ChessOnlineView, { service, uid: 'me', gameId: 'K7Q2MX', describeError: error => error.code });
        view.start();
        clearInterval(view.tickTimer);
        service.next(game(moves));
        await settled();
        return { view, sent, reports, service };
    };

    // The move leaves at once; what the server says meanwhile is shown when the piece has landed.
    let reports;
    let { view, sent, service } = await start();
    view.submitMove({ from: 'g1', to: 'f3' });
    assert.deepEqual(sent.map(({ uci, expected }) => [uci, expected]), [['g1f3', 2]], 'the clock does not pay for the animation');
    assert.equal(view.board.flying(), 1);
    service.next(game([...opening, 'g1f3', 'b8c6']));
    await settled();
    assert.equal(view.board.flying(), 1, 'the answer waits for the piece in the air');
    view.board.land();
    await settled();
    assert.equal(view.board.flying(), 1, 'now the answer is on its way');
    view.board.land();
    sent[0].resolve({ status: 'playing' });
    await settled();
    assert.equal(view.board.shown, position([...opening, 'g1f3', 'b8c6']));
    assert.ok(view.canUserMove());

    // Refused while the piece was in the air: it goes back, the reason is said, the turn stays.
    const before = [...opening, 'g1f3', 'b8c6'];
    view.submitMove({ from: 'f1', to: 'b5' });
    sent[1].reject(Object.assign(new Error('gone'), { code: 'NETWORK' }));
    await settled();
    assert.equal(view.board.shown, position(before));
    assert.deepEqual(view.options.onToast.list, [['NETWORK', 'error']]);
    assert.ok(view.canUserMove());

    // The flag had fallen before the move came: it is taken off the board.
    view.submitMove({ from: 'f1', to: 'b5' });
    service.next(game(before, { status: 'finished', result: '0-1', endReason: 'timeout' }));
    sent[2].resolve({ status: 'finished', endReason: 'timeout' });
    await settled();
    await settled();
    assert.equal(view.board.shown, position(before));
    assert.equal(view.pendingMove, null);
    view.destroy();

    // A fallen flag is reported until the server ends the game, and not on every tick.
    ({ view, reports, service } = await start(before));
    console.warn = () => {};
    view.tick();
    assert.equal(reports.length, 0);
    now += 61_000;
    view.tick();
    now += 200;
    view.tick();
    assert.equal(reports.length, 1);
    reports[0].reject(new Error('no connection'));
    await settled();
    view.tick();
    assert.equal(reports.length, 1, 'a report that got lost is not repeated at once');
    now += 3000;
    view.tick();
    assert.equal(reports.length, 2);
    reports[1].reject(Object.assign(new Error('early'), { code: 'TOO_EARLY' }));
    await settled();
    now += 3000;
    view.tick();
    assert.equal(reports.length, 3);
    service.next(game(before, { status: 'finished', result: '0-1', endReason: 'timeout' }));
    await settled();
    now += 3000;
    view.tick();
    assert.equal(reports.length, 3);
    view.destroy();
    Object.assign(console, console_);
}

window.close();
console.log('✅ Chess screens tests passed!');
