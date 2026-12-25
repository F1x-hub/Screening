// Salvo online in a hidden tab: no frames are drawn there, so the page's controller moves the game itself.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
globalThis.ZalpRules = require('../src/shared/games/zalp/ZalpRules.js');
globalThis.document = { hidden: false };
globalThis.location = { pathname: '/zalp.html' };
globalThis.history = { replaceState() {} };
const { Z } = await import('../src/shared/games/zalp/ZalpCore.js');
await import('../src/shared/games/zalp/ZalpWorld.js');
await import('../src/shared/games/zalp/ZalpEntities.js');
await import('../src/shared/games/zalp/ZalpWeapons.js');
await import('../src/shared/games/zalp/ZalpAI.js');
await import('../src/shared/games/zalp/ZalpGame.js');
const { ZalpOnline } = await import('../src/pages/zalp/ZalpOnline.js');

const settled = () => new Promise((resolve) => { setTimeout(resolve, 5); });
const seats = [{ uid: 'ann', name: 'Аня', team: 0 }, { uid: 'bob', name: 'Борис', team: 1 }];
// The page builds its games for the screen; here they need none.
const restore = Z.Game.restore;
Z.Game.restore = (opts, ...rest) => restore({ ...opts, headless: true }, ...rest);

let now = 1_000_000;
/** Bob's page: its controller with the service and the screen it talks to. */
function page(uid = 'bob') {
    const calls = [], said = [], turns = {};
    let onGame, onError;
    const answer = (name) => (...args) => { calls.push([name, ...args]); return Promise.resolve({}); };
    const service = {
        currentUser: () => ({ uid }), serverNow: () => now,
        subscribeGame: (code, data, error) => { onGame = data; onError = error; return () => {}; },
        subscribeTurn: (code, n, data) => { turns[n] = data; return () => {}; },
        ...Object.fromEntries(['join', 'leave', 'touch', 'stream', 'endTurn', 'timeout'].map((name) => [name, answer(name)])),
    };
    const ui = Object.fromEntries(['attachOnlineGame', 'showRoom', 'onlineGone', 'onlineError', 'markTitle', 'call', 'turnSkipped']
        .map((name) => [name, (...args) => said.push([name, args[0]])]));
    const online = new ZalpOnline(ui, service);
    online.enter('ABCDEF');
    return {
        online, calls, turns, doc: (value) => onGame(value), fail: (error) => onError(error),
        of: (name) => calls.filter((call) => call[0] === name), said: (name) => said.filter((entry) => entry[0] === name).length,
    };
}
const turnOf = (n, seat) => ({ n, seat, startedAtMs: now, deadlineMs: now + 90_000, left: [] });
const gameDoc = (extra) => ({ code: 'ABCDEF', status: 'playing', seed: 424242, theme: 'meadow', seats, craters: [], snapshot: null, turn: turnOf(1, 0), ...extra });

/** Ann's first turn, played on her computer: its recording and its result. */
const ann = new Z.Game({ mode: 'online', seed: 424242, theme: 'meadow', seats, mySeat: 0, headless: true });
ann.startOnlineTurn(1, 0);
const hold = (g, code, ticks) => { Z.input.press(code); for (let i = 0; i < ticks; i++) g.tick(); Z.input.release(code); };
hold(ann, 'ArrowUp', 40);
for (let i = 0; i < 1200; i++) ann.tick();
hold(ann, 'Space', 60);
while (ann.state !== 'done') ann.tick();
const recording = ann.lastEncoder.drain().data;
const result = () => ({ snapshot: ann.snapshot(), craters: ann.craters.slice() });

// ---------------------------------------------------------------- the opponent's turn ends while the tab is hidden
{
    const { online, said, turns, doc, of } = page();
    assert.equal(of('touch').length, 1, 'a page that enters a room reports itself');
    doc(gameDoc());
    assert.equal(online.game.control.kind, 'replay');
    turns[1]({ stream: recording, final: true, hash: ann.stateHash() });
    document.hidden = true;
    online.onVisibility();
    assert.equal(online.game.turnNo, 1, 'the result is not on the server yet');
    doc(gameDoc({ ...result(), turn: turnOf(2, 1) }));
    assert.equal(online.game.turnNo, 2);
    assert.equal(online.game.control.kind, 'local', 'the own turn has begun without a single frame');
    assert.equal(said('call'), 1, 'and the player is called');

    // Half of the time is gone when the player is back: the clock says what the server allows.
    turns[2](null);
    now += 60_000;
    assert.equal(online.aimLeft(), 20);
    now += 40_000;
    assert.equal(online.aimLeft(), 0);
    now -= 100_000;
    assert.equal(online.aimLeft(), Z.K.TURN_TIME);

    // Called once more shortly before the turn is lost.
    online.watch();
    assert.equal(said('call'), 1);
    now += 70_000;
    online.watch();
    online.watch();
    assert.equal(said('call'), 2);
    now -= 70_000;

    // A shot fired just before leaving again counts: the turn is played to its end and sent.
    document.hidden = false;
    online.onVisibility();
    hold(online.game, 'Space', 40);
    online.game.tick();
    assert.notEqual(online.game.state, 'aim', 'fired');
    document.hidden = true;
    online.onVisibility();
    assert.equal(online.game.state, 'done');
    await settled();
    const [[, code, n, payload]] = of('endTurn');
    assert.deepEqual([code, n], ['ABCDEF', 2]);
    assert.equal(payload.snapshot.n, 2);
    online.close();
}

// ---------------------------------------------------------------- back in the middle of the opponent's turn
{
    document.hidden = false;
    const { online, turns, doc } = page();
    doc(gameDoc());
    document.hidden = true;
    online.onVisibility();
    turns[1]({ stream: recording, final: false });
    assert.ok(online.game.control.backlog() > 1000, 'nobody played what came meanwhile');
    document.hidden = false;
    online.onVisibility();
    assert.ok((online.game.control?.backlog() ?? 0) <= 90, 'the turn is where it is on the opponent\'s screen');
    assert.equal(Z.audio.muted, false);
    online.close();
}

// ---------------------------------------------------------------- the own turn missed in a hidden tab
{
    document.hidden = true;
    const { online, said, doc } = page('ann');
    doc(gameDoc());
    assert.equal(said('call'), 1);
    doc(gameDoc({ turn: turnOf(2, 1) }));
    assert.equal(said('turnSkipped'), 1);
    assert.equal(online.game.turnNo, 2);
    online.close();
    document.hidden = false;
}

// ---------------------------------------------------------------- a waiting player who was taken out as silent comes back
{
    const { online, said, doc, fail, of } = page();
    doc({ code: 'ABCDEF', status: 'waiting', host: 'ann', seats });
    fail({ code: 'permission-denied' });
    await settled();
    assert.deepEqual(of('join'), [['join', 'ABCDEF']]);
    assert.equal(said('onlineError'), 0);
    fail({ code: 'permission-denied' });
    await settled();
    assert.equal(of('join').length, 1, 'not for ever');
    assert.equal(said('onlineError'), 1);
    online.close();
}

console.log('zalpOnline tests passed');
process.exit(0);
