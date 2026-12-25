# Games

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- The bar's «Мини-игры» links to the page `src/pages/games/games.html`: `GamesModal` in page mode
  (`new GamesModal({ mount })`) draws a catalogue there and one screen per game, routed by the hash
  (`games.html#tetris`); leaving a game returns to the catalogue, Tab is not trapped and keys typed
  in the bar never reach a game. The game screen is one card in the 1280px column (`.games-play-view`, a size
  container): the rail, the head, then the board with a 240px panel beside it. The board's height is
  `--games-board-h` and its column `--games-stage-w` (a game with another shape sets only the
  latter); the 3D games' stage keeps the page colour their scenes are lit for. The flat canvas is
  sized to that box in `setupCanvases`. Full screen is the whole document's (`:root:fullscreen`), so
  questions, toasts and notices stay over the game. `leaveRound(leave)` is the one way out of a round
  (Escape, «back», the rail's games and links): with something to lose it pauses the game and asks
  through `ConfirmDialog`; only Back in the browser leaves at once. Buttons, fields and headings around a board are the shared classes
  (`.btn`, `.icon-btn`, `.form-input`, `.modal`); a button over a board adds `.on-media`. The dialog mode stays in the class but nothing opens it now.
- The 3D arcade games keep distinct angles (Tetris straight front view of the well, Snake high
  map view, 2048 straight on from front and above, all through long lenses). The owner rejected
  sideways turns (azimuth/spin) on Tetris and 2048 as a "weird tilt": keep them square to the screen. `cameraFit.js` frames
  each angle and centres it with a view offset, so a camera move must keep the offset in place.
  `renderSupport.js` holds what the scenes share (WebGL check, rounded square, seeded random):
  import from it rather than copying into a renderer.
- Game results for the achievements: a finished game is reported once through
  `src/shared/games/gameResults.js` (`recordGameResult`), one `FieldValue.increment` write to
  `users/{uid}.gameStats.played|won.<game>` plus `feats.<game>`; keys are `GAME_IDS`, and the rules
  allow only those three maps of at most 16 games. `GamesModal` reports the games it hosts; chess,
  Battleship and Salvo report from their pages, online ones only for an end seen live (a game opened
  already finished reports nothing), so a result never counts twice. `GamesModal.reportEnd` drops an
  arcade run lost within `MIN_COUNTED_RUN_MS` (15 s), so starting and dropping games opens nothing.
- The lobbies of chess and Battleship are drawn at once, with `savedUser()` while the sign-in is being
  confirmed: a game against the bot needs no account. Lists, `player` and `lobby` are `undefined` until the
  database answers (their lines hold the place) and `null` when there is nothing. `ChessService.call` and
  `BattleshipService.call` wait for the sign-in; only an address with a game stays under the loader.
- `GamesModal` owns the menu, lifecycle, stats, overlays and keyboard routing. Each game is a
  module under `src/shared/games/`, created only when selected, with strings from `gamesI18n.js`.
  Bundled data (WordGuess, the quiz pool) lives under `src/shared/data/` and is never copied into
  `chrome.storage.local`. WordGuess puzzles are generated at build time
  (`scripts/generate_word_guess_puzzle.py`, `scripts/generate_word_guess_schedule.py`); the
  embedding model never ships in the extension.
- `libs/three.games.min.js` is the one tree-shaken three.js subset: a new import from it needs
  `npm run vendor:three` (`tests/rubiksCubeGame.test.js` checks the exports).
- Rubik's Cube: CSS `rotateZ` turns clockwise on screen, so a model turn with direction `-1`
  animates with a positive CSS angle.
- Tetris: `TetrisGame` keeps the rules and the loop; `TetrisCanvasView` draws the previews and
  the flat board, and `TetrisRenderer3D` (imported lazily in `start()`, never in jsdom) lays a
  WebGL canvas over `#gameCanvas` and adds `.has-tetris-3d` to the wrapper. Views get snapshots
  and events (`onRotate`, `onLock`, `onLinesCleared` before the rows go, `onLevelUp`,
  `onGameOver`) and never feed back; `stop()` and a lost context dispose the 3D view.
- 2048: `Game2048` keeps the grid, rules and the 2D fallback; `Game2048Renderer` (imported
  lazily in `start()`, never in jsdom) lays a WebGL canvas over `#gameCanvas` and adds `.has-3d`
  to the wrapper. The game shows a move with `animateMove()` (resolves on landing, a timer covers
  hidden tabs) and the settled grid with `sync(grid, { spawned, merged })`; the renderer never
  changes the grid. Swipes still reach the wrapper through the canvas. Its look is its own:
  floating blocks over nests in a bare floor, no board or frame (each 3D game gets its own
  idea; chess keeps the only framed board).
- Chess 3D: piece geometries carry two material groups (0 wood, 1 metal), so pieces take
  material pairs. `setPosition()` accepts `mate` (the mated king's square) and keeps that king
  lying down; `animateMove()` resolves only after a mated king has fallen. Effects (landing
  squash, ripples, knocks, check wobble) are cosmetic and may be overwritten by
  `setPosition()`. The shadow map is redrawn only on `requestRender()` with shadows; the check
  pulse asks for frames without them.
- Each 3D game has its own spatial idea; do not give them a shared board, stand or frame.
  Tetris is a well of light tubes in empty space; Battleship is open sea with no frame (the
  transparent sea plane fades out past the field, buoys mark it, labels lie on the water with
  `depthTest: false`).
- Battleship's ship parts are `SHIP_PARTS` (hull, boot, deck, structure, metal, glass), one
  geometry and one material per part. Blasts light the water from a fixed pool of two
  `PointLight`s that stay in the scene at zero intensity: adding or removing a light would
  recompile every lit material mid-game.
- Numbers on the WebGL boards (2048 tiles, Snake scores) are drawn once into textures with
  Onest, so the game loads that font before it builds its renderer.
- The lobbies of chess and Battleship share one layout: starting a game on the left, the lists
  of games in a 400px column on the right, one column up to 1024px.
- Battleship, chess and Salvo («Залп») are full pages. Online play has one writer each, the
  server-owned `battleship`, `chess` and `zalp` functions (Bearer ID token, extension-origin
  CORS, approved profile), and clients never write their collections. Each pure UMD rules file is
  copied byte for byte into `functions/` (`battleshipRules.js`, `chessRules.js`, `zalpRules.js`),
  and a test enforces the copy. Games against the computer never reach the server.
- The notices of chess and Battleship (`ChessNotifier.js`, `BattleshipNotifier.js`, started by the bar)
  run on the games' own pages too and ask the open ones over the game's channel what the person sees
  (`openPages`): a visible lobby lists everything, a visible game needs no word about itself, a game open
  in a hidden tab calls by itself. A challenge is told everywhere else, and a notice leaves when its
  event is over. Salvo has none on other pages: its page calls by a sound and the tab's title.
- Online chess sends a move while its piece still flies. Snapshots are applied one by one after that
  flight (`ChessOnlineView.applying`), so an older position never comes back over the move; a move that
  came too late is taken off the board (`takeBack`), and a fallen flag is reported again every 3 s until
  the server agrees. An answer of the bot counts only for the position it was asked for.
- Battleship keeps idle timers on the server clock (`serverTimeMs`). Its WebGL boards keep an
  invisible ARIA grid that owns focus, keys and what screen readers hear, and fall back to the
  flat board without WebGL or after a lost context; chess has the same flat fallback.
- Salvo is deterministic: every rule runs in `Game.tick()` at 120 Hz on per-tick controls,
  randomness comes from a per-turn seeded generator, and camera, particles and toasts never feed
  back. The server never runs the physics but checks every turn result
  (`ZalpRules.checkSnapshot`), and a turn stream must continue exactly where the stored one ends
  (`STREAM_POSITION`). Its runs are `<mask>x<count>` in base 36, where «x» is the number 33 too: read
  them with `decodeRun`, never `split('x')`, which lost every turn with a key held for 33 ticks. Terrain fades subtract from the density and never multiply it, so no
  island is sliced flat at the map edge. `zalp.css` is token-only.
- A hidden tab gets no frames, so `ZalpOnline.onVisibility()` plays what is due at once with
  `ZalpGame.rush` (ticks without picture or sound): the end of a shot already fired when the tab hides,
  the others' turn down to the usual delay of the stream when it returns. The own turn begins in a hidden
  tab with a call. The shown timer is what the server still allows (`aimLeft`); the simulation keeps its
  own 45 s, or replays would differ. A page in a waiting room reports every 90 s (`touch`); the function
  drops a seat silent for `SILENT_MS` (4 min) and passes the room to the next player.
- Snake: `SnakeGame` keeps rules, timing, input and the flat 2D board; `SnakeRenderer3D`
  (imported lazily in `start()`, never in jsdom) puts a WebGL canvas under `#gameCanvas`, which
  then draws only the start hint (`.snake-3d` on the wrapper). The view reads `snake`,
  `prevSnake` (cells before the last step), `stepCount` and `getStepProgress()` every frame and
  hears `onEat` / `onGameOver`; it shows the board one step behind the rules, so the eaten apple
  stays until the head reaches it. With the 3D view up the modal's `onGameOver` waits
  `GAME_OVER_DELAY_MS` for the death animation; `stop()` clears that timer. Pause keeps the
  travelled part of the step. Its idea: 400 separate tiles floating in the void that react to
  the snake (sink, glow, ripple); no board, stand or walls, the field ends where the tiles do.
- Salvo's renderer draws into an off-screen target (RGBA16F with `EXT_color_buffer_float`,
  multisampled when it can) and `present()` adds bloom, grading and the flash; without the
  post targets it draws straight to the canvas. `ZalpGame.render()` collects point lights each
  frame from particles flagged `light` (`li`, `lcol`, `flash`) and from flying shells. `Z.FX`
  runs inside `tick()` but only adds particles with `Math.random`; it must never touch state.
- Unit suites: `test:battleship`, `test:chess`, `test:zalp`; two-browser specs:
  `npm run test:e2e -- battleship` (or `chess`, `zalp`).
