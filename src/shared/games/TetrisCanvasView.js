import { getCanvasViewSize } from './gamesI18n.js';

/**
 * Flat 2D view of Tetris: the board canvas and the next and hold previews.
 * The board is the fallback when WebGL is missing; the previews are always
 * drawn here. It reads a snapshot from TetrisGame and owns no game state.
 */

const PREVIEW_CELL = 16;

function shade(hex, amount) {
    const value = parseInt(hex.slice(1), 16);
    const channel = shift => {
        const c = (value >> shift) & 255;
        const target = amount < 0 ? 0 : 255;
        return Math.round(c + (target - c) * Math.abs(amount));
    };
    return `rgb(${channel(16)}, ${channel(8)}, ${channel(0)})`;
}

/** A rounded, lit block: a vertical gradient, a top highlight and a darker rim. */
export function drawBlock(ctx, x, y, size, color, alpha = 1) {
    const inset = Math.max(1, size * 0.06);
    const radius = Math.max(2, size * 0.2);
    const left = x + inset;
    const top = y + inset;
    const side = size - inset * 2;
    ctx.save();
    ctx.globalAlpha *= alpha;
    const gradient = ctx.createLinearGradient(left, top, left, top + side);
    if (gradient?.addColorStop) {
        gradient.addColorStop(0, shade(color, 0.28));
        gradient.addColorStop(0.55, color);
        gradient.addColorStop(1, shade(color, -0.32));
        ctx.fillStyle = gradient;
    } else {
        ctx.fillStyle = color;
    }
    ctx.beginPath();
    ctx.roundRect(left, top, side, side, radius);
    ctx.fill();
    ctx.strokeStyle = shade(color, -0.45);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.32)';
    ctx.beginPath();
    ctx.roundRect(left + side * 0.16, top + side * 0.1, side * 0.68, side * 0.16, side * 0.08);
    ctx.fill();
    ctx.restore();
}

export class TetrisCanvasView {
    constructor(canvas, nextCanvas, holdCanvas, { cols, rows, blockSize }) {
        this.canvas = canvas;
        this.ctx = canvas?.getContext('2d') || null;
        this.nextCanvas = nextCanvas;
        this.nextCtx = nextCanvas?.getContext('2d') || null;
        this.holdCanvas = holdCanvas;
        this.holdCtx = holdCanvas?.getContext('2d') || null;
        this.cols = cols;
        this.rows = rows;
        this.blockSize = blockSize;
    }

    drawNext(piece) {
        this.drawPreview(this.nextCtx, this.nextCanvas, piece);
    }

    drawHold(piece, dimmed) {
        this.drawPreview(this.holdCtx, this.holdCanvas, piece, dimmed);
    }

    drawPreview(ctx, canvas, piece, dimmed = false) {
        if (!ctx || !canvas) return;
        const { width, height } = getCanvasViewSize(canvas);
        ctx.clearRect(0, 0, width, height);
        if (!piece) return;
        // Centre the piece's filled cells, not its padded matrix.
        const cells = [];
        piece.shape.forEach((row, r) => row.forEach((value, c) => { if (value) cells.push([r, c]); }));
        const minR = Math.min(...cells.map(([r]) => r));
        const maxR = Math.max(...cells.map(([r]) => r));
        const minC = Math.min(...cells.map(([, c]) => c));
        const maxC = Math.max(...cells.map(([, c]) => c));
        const offsetX = (width - (maxC - minC + 1) * PREVIEW_CELL) / 2;
        const offsetY = (height - (maxR - minR + 1) * PREVIEW_CELL) / 2;
        cells.forEach(([r, c]) => drawBlock(ctx, offsetX + (c - minC) * PREVIEW_CELL, offsetY + (r - minR) * PREVIEW_CELL,
            PREVIEW_CELL, piece.color, dimmed ? 0.4 : 1));
    }

    /** @param {{ grid: Array, piece: Object|null, x: number, y: number, ghostY: number, over: boolean }} snapshot */
    render(snapshot) {
        const ctx = this.ctx;
        if (!ctx) return;
        const bs = this.blockSize;
        const { width, height } = getCanvasViewSize(this.canvas);
        ctx.clearRect(0, 0, width, height);

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
        ctx.lineWidth = 1;
        for (let r = 0; r <= this.rows; r++) {
            ctx.beginPath();
            ctx.moveTo(0, r * bs);
            ctx.lineTo(this.cols * bs, r * bs);
            ctx.stroke();
        }
        for (let c = 0; c <= this.cols; c++) {
            ctx.beginPath();
            ctx.moveTo(c * bs, 0);
            ctx.lineTo(c * bs, this.rows * bs);
            ctx.stroke();
        }

        for (let r = 0; r < this.rows; r++) {
            for (let c = 0; c < this.cols; c++) {
                if (snapshot.grid[r][c]) drawBlock(ctx, c * bs, r * bs, bs, snapshot.grid[r][c], snapshot.over ? 0.55 : 1);
            }
        }

        const piece = snapshot.piece;
        if (!piece || snapshot.over) return;
        const matrix = piece.shape;
        ctx.strokeStyle = piece.color;
        ctx.lineWidth = 1.5;
        ctx.globalAlpha = 0.35;
        for (let r = 0; r < matrix.length; r++) {
            for (let c = 0; c < matrix[r].length; c++) {
                if (!matrix[r][c]) continue;
                ctx.beginPath();
                ctx.roundRect((snapshot.x + c) * bs + 2, (snapshot.ghostY + r) * bs + 2, bs - 4, bs - 4, bs * 0.18);
                ctx.stroke();
            }
        }
        ctx.globalAlpha = 1;
        for (let r = 0; r < matrix.length; r++) {
            for (let c = 0; c < matrix[r].length; c++) {
                if (matrix[r][c]) drawBlock(ctx, (snapshot.x + c) * bs, (snapshot.y + r) * bs, bs, piece.color);
            }
        }
    }
}
