import { getCanvasViewSize, t } from './gamesI18n.js';

/** True when this browser can draw the 3D board (checked before three.js is loaded). */
function canUseWebGL(doc = globalThis.document) {
    if (typeof globalThis.WebGLRenderingContext === 'undefined' || !doc?.createElement) return false;
    try {
        const probe = doc.createElement('canvas');
        return Boolean(probe.getContext('webgl2') || probe.getContext('webgl'));
    } catch {
        return false;
    }
}

/**
 * Snake rules, timing and input. Drawing belongs to a view: the three.js board
 * (`SnakeRenderer3D.js`, loaded lazily) or, without WebGL, the flat 2D canvas below.
 * The view only reads `snake`, `prevSnake`, `food`, `stepCount` and the step progress,
 * and hears about meals and the end of a round; it never changes the game.
 */
export class SnakeGame {
    static GRID_SIZE = 20; // 20x20 cells
    // Direction changes typed faster than one step are queued, up to this many.
    static MAX_QUEUED_TURNS = 2;
    // How long the 3D board shows the end of a round before the overlay covers it.
    static GAME_OVER_DELAY_MS = 1250;

    constructor(canvas, nextCanvas, callbacks, audio) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.nextCanvas = nextCanvas;
        this.nextCtx = nextCanvas?.getContext('2d') || null;
        this.callbacks = callbacks;
        this.audio = audio;

        this.snake = [];
        // Cells the snake held before the last step: the view slides each segment from here.
        this.prevSnake = [];
        this.stepCount = 0;
        this.dir = { x: 1, y: 0 };
        this.turnQueue = [];
        this.food = { x: 0, y: 0, isGold: false };

        this.score = 0;
        this.applesEaten = 0;
        this.highScore = 0;

        this.isGameOver = false;
        this.isWon = false;
        this.isPaused = false;
        // A new round stands still until the first direction, so it never starts unattended.
        this.isWaitingForStart = true;
        this.animFrameId = null;
        this.lastStepTime = 0;
        this.pausedProgress = 0;
        this.boostMultiplier = 1;

        this.view = null;
        this.viewToken = 0;
        this.stopped = false;

        this.loadHighScore();
        this.resetState();
    }

    get cellSize() {
        return getCanvasViewSize(this.canvas).width / SnakeGame.GRID_SIZE;
    }

    async loadHighScore() {
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
            try {
                const res = await chrome.storage.local.get('snakeHighScore');
                this.highScore = res?.snakeHighScore || 0;
                this.callbacks.onStatsUpdate({ highScore: this.highScore });
            } catch { /* default */ }
        }
    }

    saveHighScore() {
        if (this.score > this.highScore) {
            this.highScore = this.score;
            if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
                chrome.storage.local.set({ snakeHighScore: this.highScore });
            }
        }
    }

    resetState() {
        this.snake = [
            { x: 10, y: 10 },
            { x: 9, y: 10 },
            { x: 8, y: 10 }
        ];
        this.prevSnake = this.snake.map(segment => ({ ...segment }));
        this.stepCount = 0;
        this.dir = { x: 1, y: 0 };
        this.turnQueue = [];
        this.score = 0;
        this.applesEaten = 0;
        this.spawnFood();
    }

    /** Places food on a random free cell; returns false when the board is full. */
    spawnFood() {
        const free = [];
        for (let y = 0; y < SnakeGame.GRID_SIZE; y++) {
            for (let x = 0; x < SnakeGame.GRID_SIZE; x++) {
                if (!this.snake.some(segment => segment.x === x && segment.y === y)) free.push({ x, y });
            }
        }
        if (!free.length) return false;
        const cell = free[Math.floor(Math.random() * free.length)];
        this.food = { ...cell, isGold: this.applesEaten > 0 && this.applesEaten % 5 === 0 };
        return true;
    }

    setDirection(dx, dy) {
        if (this.isWaitingForStart) {
            this.isWaitingForStart = false;
            this.lastStepTime = performance.now();
            if (dx === -this.dir.x && dy === -this.dir.y) {
                // At rest the snake may set off backwards: it turns round instead of biting itself.
                this.snake.reverse();
                this.prevSnake = this.snake.map(segment => ({ ...segment }));
                this.dir = { x: dx, y: dy };
                this.render();
                return;
            }
        }
        // Validate against the last queued turn so quick two-key turns are kept.
        const last = this.turnQueue[this.turnQueue.length - 1] || this.dir;
        if ((dx === last.x && dy === last.y) || (dx === -last.x && dy === -last.y)) return;
        if (this.turnQueue.length >= SnakeGame.MAX_QUEUED_TURNS) return;
        this.turnQueue.push({ x: dx, y: dy });
    }

    setBoost(isBoosting) {
        this.boostMultiplier = isBoosting ? 2.5 : 1;
    }

    step() {
        if (this.isPaused || this.isGameOver) return;
        if (this.turnQueue.length) this.dir = this.turnQueue.shift();

        const head = {
            x: this.snake[0].x + this.dir.x,
            y: this.snake[0].y + this.dir.y
        };

        if (head.x < 0 || head.x >= SnakeGame.GRID_SIZE || head.y < 0 || head.y >= SnakeGame.GRID_SIZE) {
            this.handleGameOver({ crash: head });
            return;
        }

        // The tail moves away this step unless the head eats, so it is not an obstacle.
        const eats = head.x === this.food.x && head.y === this.food.y;
        const body = eats ? this.snake : this.snake.slice(0, -1);
        if (body.some(seg => seg.x === head.x && seg.y === head.y)) {
            this.handleGameOver({ crash: head });
            return;
        }

        this.prevSnake = this.snake.map(segment => ({ ...segment }));
        this.snake.unshift(head);
        this.stepCount++;

        if (eats) {
            const meal = { ...this.food };
            this.applesEaten++;
            this.score += this.food.isGold ? 50 : 15;
            this.audio.eat();
            this.saveHighScore();

            this.callbacks.onStatsUpdate({
                score: this.score,
                lines: this.applesEaten,
                level: Math.floor(this.applesEaten / 5) + 1,
                highScore: this.highScore
            });

            const hasRoom = this.spawnFood();
            this.view?.onEat?.({ ...meal, points: meal.isGold ? 50 : 15, step: this.stepCount });
            if (!hasRoom) {
                this.handleGameOver({ won: true });
                return;
            }
        } else {
            this.snake.pop();
        }

        this.render();
    }

    handleGameOver({ won = false, crash = null } = {}) {
        this.isGameOver = true;
        this.isWon = won;
        if (won) this.audio.clear();
        else this.audio.gameOver();
        this.saveHighScore();
        this.render();
        if (this.view) {
            // The 3D board plays its ending first; the overlay follows once it is over.
            this.view.onGameOver?.({ won, crash });
            clearTimeout(this.gameOverTimer);
            this.gameOverTimer = setTimeout(() => {
                this.gameOverTimer = null;
                if (!this.stopped) this.callbacks.onGameOver(this.score, { won });
            }, SnakeGame.GAME_OVER_DELAY_MS);
            return;
        }
        this.callbacks.onGameOver(this.score, { won });
    }

    getStepInterval() {
        const baseSpeed = Math.max(60, 160 - Math.floor(this.applesEaten / 4) * 10);
        return baseSpeed / this.boostMultiplier;
    }

    /** How far (0..1) the snake has slid from `prevSnake` towards `snake` at `now`. */
    getStepProgress(now = performance.now()) {
        if (this.isWaitingForStart || this.isGameOver) return 1;
        if (this.isPaused) return this.pausedProgress;
        return Math.min(1, Math.max(0, (now - this.lastStepTime) / this.getStepInterval()));
    }

    start() {
        this.stopped = false;
        this.isPaused = false;
        this.isGameOver = false;
        // The sidebar is shared by every game: a new round replaces the previous round's numbers.
        this.callbacks.onStatsUpdate({
            score: this.score,
            lines: this.applesEaten,
            level: Math.floor(this.applesEaten / 5) + 1,
            highScore: this.highScore
        });
        this.lastStepTime = performance.now();
        const loop = (timestamp) => {
            if (!this.isPaused && !this.isGameOver && !this.isWaitingForStart) {
                if (timestamp - this.lastStepTime > this.getStepInterval()) {
                    this.step();
                    this.lastStepTime = timestamp;
                }
            }
            this.view?.frame(timestamp);
            this.animFrameId = requestAnimationFrame(loop);
        };
        this.animFrameId = requestAnimationFrame(loop);
        this.mountView();
        this.render();
    }

    togglePause() {
        if (this.isGameOver) return;
        const now = performance.now();
        if (!this.isPaused) {
            // Remember the part of the step already travelled so the board does not jump on resume.
            this.pausedProgress = this.getStepProgress(now);
            this.isPaused = true;
        } else {
            this.isPaused = false;
            this.lastStepTime = now - this.pausedProgress * this.getStepInterval();
        }
        this.callbacks.onPauseToggle(this.isPaused);
        this.render();
    }

    stop() {
        this.stopped = true;
        this.viewToken++;
        clearTimeout(this.gameOverTimer);
        this.gameOverTimer = null;
        if (this.animFrameId) {
            cancelAnimationFrame(this.animFrameId);
            this.animFrameId = null;
        }
        this.unmountView();
    }

    // --- View ------------------------------------------------------------------

    /** Loads the three.js board lazily; without WebGL the flat canvas stays. */
    async mountView() {
        if (this.view || !this.canvas?.parentElement || !canUseWebGL(this.canvas.ownerDocument)) return;
        const token = ++this.viewToken;
        try {
            // The scores are drawn once into textures, so their font has to be ready first.
            const [{ SnakeRenderer3D }] = await Promise.all([
                import('./SnakeRenderer3D.js'),
                this.canvas.ownerDocument.fonts?.load('700 48px Onest', '+0123456789').catch(() => null)
            ]);
            if (this.stopped || token !== this.viewToken || this.view) return;
            this.view = new SnakeRenderer3D(this.canvas.parentElement, {
                game: this,
                onContextLost: () => {
                    // A lost GPU context falls back to the flat board for the rest of the round.
                    this.unmountView();
                    this.render();
                }
            });
            this.canvas.parentElement.classList.add('snake-3d');
            this.render();
        } catch (error) {
            console.warn('[Snake] 3D board unavailable, using the flat one:', error);
            this.unmountView();
            this.render();
        }
    }

    unmountView() {
        this.view?.dispose();
        this.view = null;
        this.canvas?.parentElement?.classList.remove('snake-3d');
    }

    render() {
        if (this.view) {
            // The 3D view redraws every frame; the 2D canvas above it keeps only the start hint.
            const { width, height } = getCanvasViewSize(this.canvas);
            this.ctx.clearRect(0, 0, width, height);
            if (this.isWaitingForStart && !this.isPaused) this.drawStartHint(width, (height - width) / 2);
            return;
        }
        this.render2D();
    }

    /** Flat board used without WebGL. */
    render2D() {
        const cs = this.cellSize;
        const { width, height } = getCanvasViewSize(this.canvas);
        const boardSize = SnakeGame.GRID_SIZE * cs;
        const gridOffsetY = (height - boardSize) / 2;
        this.ctx.clearRect(0, 0, width, height);

        this.ctx.fillStyle = '#05070a';
        this.ctx.fillRect(0, gridOffsetY, boardSize, boardSize);

        this.ctx.strokeStyle = 'rgba(34, 197, 94, 0.08)';
        this.ctx.lineWidth = 1;
        for (let i = 0; i <= SnakeGame.GRID_SIZE; i++) {
            this.ctx.beginPath();
            this.ctx.moveTo(0, gridOffsetY + i * cs);
            this.ctx.lineTo(boardSize, gridOffsetY + i * cs);
            this.ctx.stroke();

            this.ctx.beginPath();
            this.ctx.moveTo(i * cs, gridOffsetY);
            this.ctx.lineTo(i * cs, gridOffsetY + boardSize);
            this.ctx.stroke();
        }

        if (!this.isWon) {
            const fx = this.food.x * cs;
            const fy = gridOffsetY + this.food.y * cs;
            this.ctx.fillStyle = this.food.isGold ? '#eab308' : '#ef4444';
            this.ctx.beginPath();
            this.ctx.arc(fx + cs / 2, fy + cs / 2, cs / 2 - 1, 0, Math.PI * 2);
            this.ctx.fill();
        }

        const eye = Math.max(2, Math.round(cs / 6));
        this.snake.forEach((seg, idx) => {
            const sx = seg.x * cs;
            const sy = gridOffsetY + seg.y * cs;
            if (idx === 0) {
                this.ctx.fillStyle = '#4ade80';
                this.ctx.fillRect(sx + 1, sy + 1, cs - 2, cs - 2);
                this.ctx.fillStyle = '#090b10';
                this.ctx.fillRect(sx + eye + 1, sy + eye + 1, eye, eye);
                this.ctx.fillRect(sx + cs - eye * 2 - 1, sy + eye + 1, eye, eye);
            } else {
                this.ctx.fillStyle = idx % 2 === 0 ? '#22c55e' : '#16a34a';
                this.ctx.fillRect(sx + 1, sy + 1, cs - 2, cs - 2);
            }
        });

        if (this.isWaitingForStart && !this.isPaused) this.drawStartHint(boardSize, gridOffsetY);
    }

    /** A band under the resting snake says how to set it off. */
    drawStartHint(boardSize, gridOffsetY) {
        const ctx = this.ctx;
        const fontSize = Math.max(12, Math.round(boardSize / 26));
        const bandHeight = fontSize * 2.6;
        const inset = Math.round(boardSize / 20);
        const centerY = gridOffsetY + boardSize * 0.75;
        ctx.fillStyle = 'rgba(9, 11, 16, 0.82)';
        ctx.beginPath();
        ctx.roundRect(inset, centerY - bandHeight / 2, boardSize - inset * 2, bandHeight, Math.round(fontSize * 0.6));
        ctx.fill();
        ctx.fillStyle = '#e5e7eb';
        ctx.font = `600 ${fontSize}px Inter, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(t('overlay.snake_start'), boardSize / 2, centerY + 1, boardSize - inset * 4);
    }
}
