import {
    AdditiveBlending,
    BackSide,
    BoxGeometry,
    CanvasTexture,
    CircleGeometry,
    Color,
    CylinderGeometry,
    DirectionalLight,
    Group,
    HemisphereLight,
    Mesh,
    MeshBasicMaterial,
    MeshPhysicalMaterial,
    MeshStandardMaterial,
    NeutralToneMapping,
    PCFShadowMap,
    PerspectiveCamera,
    Plane,
    PlaneGeometry,
    PMREMGenerator,
    PointLight,
    Quaternion,
    Raycaster,
    RepeatWrapping,
    RingGeometry,
    Scene,
    Shape,
    ShapeGeometry,
    SphereGeometry,
    SRGBColorSpace,
    Vector2,
    Vector3,
    WebGLRenderer
} from '../../../../libs/three.games.min.js';
import { BattleshipBoard } from './BattleshipBoard.js';
import { SHIP_DECK, SHIP_LENGTH, SHIP_PARTS, createShipModels, disposeShipModels } from './BattleshipShipModels.js';

/**
 * One Battleship board drawn with WebGL: a patch of open sea with no board
 * and no frame. The water runs out past the field and fades into the dark;
 * the field is a grid of light projected onto the water, marked by buoys
 * that ride the swell with blinking lamps, and its coordinates glow on the
 * water around it. Warships with planked decks ride the waves
 * and leave a wake; misses as white dots, hits as red crosses with fire, sunk
 * ships as dark wrecks in an oil slick. A shot flies in on an arc and lands
 * with a splash, or with a flash that lights the water, sparks and smoke; a
 * sinking ship goes down in a chain of blasts under a column of smoke.
 *
 * It keeps the interface of BattleshipBoard (`update`, `setActiveIndex`,
 * `focusCell`, `cellFromPoint`, `grid`, `destroy`) and keeps a BattleshipBoard
 * inside: an invisible ARIA grid that owns keyboard focus and what screen
 * readers hear, while the canvas takes the pointer. When WebGL is missing or
 * its context is lost, that grid is shown and the board plays on flat.
 *
 * Board colours are game content (docs/design-system.md, exception 3).
 */

const SIZE = 10;
// The coordinates float on the water in a band this wide around the field.
const RIM = 0.92;
const FRAME_OUTER = SIZE + RIM * 2;
// The water plane runs this far past the field before it fades out.
const SEA_SPAN = SIZE + 9;
const LABEL_Y = 0.06;
const OVERLAY_Y = 0.05;
const CROSS_Y = Object.freeze({ water: 0.064, ship: 0.36, wreck: 0.24 });
const PREVIEW_LIFT = 0.08;
const IMPACT_DELAY_MS = 300;
const IDLE_FRAME_MS = 32;
const VIEW_ELEVATION = Object.freeze({ '3d': 0.82, top: 1.5 });
export const WAVE_AMPLITUDE = 0.03;

const MARK = Object.freeze({ UNKNOWN: '.', MISS: 'o', HIT: 'x', SUNK: '#', CLEAR: '*' });
const DEFAULT_COLUMNS = Object.freeze(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']);

const PALETTE = Object.freeze({
    seaOwn: '#1d4b60',
    seaEnemy: '#183e55',
    gridLine: '#d3e3ec',
    frame: '#1b1e23',
    trim: '#9aa1ab',
    label: 'rgba(200, 207, 216, 0.95)',
    hull: '#7d8893',
    boot: '#24282e',
    deck: '#b48a5e',
    structure: '#d4d9df',
    metal: '#2d3137',
    glass: '#16222d',
    buoy: '#e7eaee',
    buoyBand: '#2a2f36',
    buoyLamp: '#ffc56b',
    glassGlow: '#5fa8d8',
    wreckHull: '#4f545b',
    wreckBoot: '#1d1f22',
    wreckDeck: '#3a2e24',
    wreckStructure: '#5f646b',
    wreckMetal: '#1c1e21',
    wreckGlass: '#111418',
    slick: '#0b0d10',
    ghost: '#d5dae1',
    preview: '#eef2f6',
    danger: '#e5484d',
    miss: '#eef2f6',
    clear: '#8f979f',
    marker: '#ffffff',
    flame: '#ff7a2e',
    flameCore: '#ffd27a',
    spark: '#ffcf8a',
    tracer: '#ffe3b0',
    blastLight: '#ff9a4a',
    soot: '#26292e',
    smoke: '#7b8189',
    debris: '#3a3d42',
    foam: '#f3f6f9'
});

// Sum of four travelling sines; the shader and the ships share it, so hulls ride
// the same swell the water shows.
const WAVE_GLSL = `
float bsWaveHeight(vec2 p, float t) {
    return 0.55 * sin(0.9 * p.x + 1.3 * t)
        + 0.35 * sin(1.4 * p.y - 1.1 * t + 0.7)
        + 0.25 * sin(1.9 * (p.x + p.y) + 1.7 * t + 1.3)
        + 0.12 * sin(3.1 * p.x - 2.3 * p.y + 2.1 * t);
}
vec2 bsWaveSlope(vec2 p, float t) {
    float c = 0.475 * cos(1.9 * (p.x + p.y) + 1.7 * t + 1.3);
    float d = 0.12 * cos(3.1 * p.x - 2.3 * p.y + 2.1 * t);
    return vec2(
        0.495 * cos(0.9 * p.x + 1.3 * t) + c + 3.1 * d,
        0.49 * cos(1.4 * p.y - 1.1 * t + 0.7) + c - 2.3 * d
    );
}`;

const WAVE_HEIGHT_GLSL = WAVE_GLSL.slice(0, WAVE_GLSL.indexOf('vec2 bsWaveSlope'));

/** Unscaled swell height at a board point (x, z) and time t in seconds. */
export function waveHeight(x, z, t) {
    return 0.55 * Math.sin(0.9 * x + 1.3 * t)
        + 0.35 * Math.sin(1.4 * z - 1.1 * t + 0.7)
        + 0.25 * Math.sin(1.9 * (x + z) + 1.7 * t + 1.3)
        + 0.12 * Math.sin(3.1 * x - 2.3 * z + 2.1 * t);
}

/** d(waveHeight)/dx and d(waveHeight)/dz. */
export function waveSlope(x, z, t) {
    const c = 0.475 * Math.cos(1.9 * (x + z) + 1.7 * t + 1.3);
    const d = 0.12 * Math.cos(3.1 * x - 2.3 * z + 2.1 * t);
    return {
        x: 0.495 * Math.cos(0.9 * x + 1.3 * t) + c + 3.1 * d,
        z: 0.49 * Math.cos(1.4 * z - 1.1 * t + 0.7) + c - 2.3 * d
    };
}

/** Board-space centre of a cell: column A on the left (-x), row 1 at the far side (-z). */
export function cellCenter(index, size = SIZE) {
    const column = index % size;
    const row = Math.floor(index / size);
    return { x: column - (size - 1) / 2, z: row - (size - 1) / 2 };
}

export function cellAtWorld(x, z, size = SIZE) {
    const column = Math.floor(x + size / 2);
    const row = Math.floor(z + size / 2);
    if (!Number.isFinite(column) || !Number.isFinite(row)) return null;
    if (column < 0 || row < 0 || column >= size || row >= size) return null;
    return row * size + column;
}

/**
 * Where a ship model goes: the centre of its cells and its heading. Models lie
 * along +x with the bow forward, so horizontal ships face right and vertical
 * ones turn to face the far side.
 */
export function shipPose(ship, size = SIZE) {
    const offset = (ship.length - 1) / 2;
    const column = ship.vertical ? ship.x : ship.x + offset;
    const row = ship.vertical ? ship.y + offset : ship.y;
    return {
        x: column - (size - 1) / 2,
        z: row - (size - 1) / 2,
        rotationY: ship.vertical ? Math.PI / 2 : 0,
        bow: ship.vertical ? { x: 0, z: -1 } : { x: 1, z: 0 }
    };
}

export function shipKey(ship) {
    return `${ship.x},${ship.y},${ship.length},${ship.vertical ? 'v' : 'h'}`;
}

/** The ship a placement preview shows, from the cells it covers. */
export function shipFromCells(cells, size = SIZE) {
    if (!Array.isArray(cells) || !cells.length) return null;
    const sorted = [...cells].sort((a, b) => a - b);
    const vertical = sorted.length > 1 && sorted[1] - sorted[0] === size;
    return { x: sorted[0] % size, y: Math.floor(sorted[0] / size), length: sorted.length, vertical };
}

function mulberry32(seed) {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function hashString(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    return hash >>> 0;
}

const clamp01 = value => Math.min(1, Math.max(0, value));
const easeInOut = t => (t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2);
const easeOut = t => 1 - (1 - t) ** 3;

function lay(geometry) {
    geometry.rotateX(-Math.PI / 2);
    return geometry;
}

/** Four corner brackets: the keyboard cursor. */
function bracketShapes(size, arm, width) {
    const half = size / 2;
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
        const shape = new Shape();
        const x = sx * half;
        const y = sy * half;
        shape.moveTo(x, y);
        shape.lineTo(x - sx * arm, y);
        shape.lineTo(x - sx * arm, y - sy * width);
        shape.lineTo(x - sx * width, y - sy * width);
        shape.lineTo(x - sx * width, y - sy * arm);
        shape.lineTo(x, y - sy * arm);
        shape.closePath();
        return shape;
    });
}

/** Four short bars around a ring: the sight over the cell about to be shot. */
function tickShapes(inner, outer, width) {
    const w = width / 2;
    return [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => {
        const shape = new Shape();
        if (dx) {
            shape.moveTo(dx * inner, -w);
            shape.lineTo(dx * outer, -w);
            shape.lineTo(dx * outer, w);
            shape.lineTo(dx * inner, w);
        } else {
            shape.moveTo(-w, dy * inner);
            shape.lineTo(-w, dy * outer);
            shape.lineTo(w, dy * outer);
            shape.lineTo(w, dy * inner);
        }
        shape.closePath();
        return shape;
    });
}

/** A diagonal cross: a plus sign of `size` with arms `thickness` wide, turned 45°. */
function crossShape(size, thickness) {
    const a = size / 2;
    const h = thickness / 2;
    const points = [[h, h], [h, a], [-h, a], [-h, h], [-a, h], [-a, -h], [-h, -h], [-h, -a], [h, -a], [h, -h], [a, -h], [a, h]];
    const c = Math.SQRT1_2;
    const shape = new Shape();
    points.forEach(([x, y], index) => {
        const px = (x - y) * c;
        const py = (x + y) * c;
        if (index === 0) shape.moveTo(px, py);
        else shape.lineTo(px, py);
    });
    shape.closePath();
    return shape;
}

function canvas2d(doc, width, height = width) {
    const canvas = doc.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return { canvas, ctx: canvas.getContext('2d') };
}

/** Tileable ripples as a normal map: integer frequencies wrap seamlessly. */
function rippleTexture(doc) {
    const size = 256;
    const { canvas, ctx } = canvas2d(doc, size);
    const image = ctx.createImageData(size, size);
    const random = mulberry32(7);
    const tau = Math.PI * 2;
    const waves = Array.from({ length: 10 }, () => ({
        fx: Math.round(1 + random() * 6) * (random() < 0.5 ? -1 : 1),
        fy: Math.round(1 + random() * 6) * (random() < 0.5 ? -1 : 1),
        phase: random() * tau,
        amp: 0.35 + random() * 0.65
    }));
    for (let j = 0; j < size; j++) {
        for (let i = 0; i < size; i++) {
            let dx = 0;
            let dy = 0;
            for (const wave of waves) {
                const c = Math.cos(tau * (wave.fx * i / size + wave.fy * j / size) + wave.phase) * wave.amp;
                dx += c * wave.fx;
                dy += c * wave.fy;
            }
            const nx = -dx * 0.05;
            const ny = -dy * 0.05;
            const length = Math.hypot(nx, ny, 1);
            const offset = (j * size + i) * 4;
            image.data[offset] = ((nx / length) * 0.5 + 0.5) * 255;
            image.data[offset + 1] = ((ny / length) * 0.5 + 0.5) * 255;
            image.data[offset + 2] = ((1 / length) * 0.5 + 0.5) * 255;
            image.data[offset + 3] = 255;
        }
    }
    ctx.putImageData(image, 0, 0);
    const texture = new CanvasTexture(canvas);
    texture.wrapS = RepeatWrapping;
    texture.wrapT = RepeatWrapping;
    texture.repeat.set(9, 9);
    return texture;
}

/** Column letters on the water beyond the far and near edges, row numbers beside the field. */
function labelTexture(doc, columns) {
    const size = 1024;
    const { canvas, ctx } = canvas2d(doc, size);
    const unit = size / FRAME_OUTER;
    const toPixel = value => (value / FRAME_OUTER + 0.5) * size;
    ctx.fillStyle = PALETTE.label;
    ctx.shadowColor = 'rgba(0, 10, 20, 0.85)';
    ctx.shadowBlur = unit * 0.12;
    ctx.font = `600 ${Math.round(unit * 0.38)}px system-ui, "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const edge = SIZE / 2 + RIM * 0.5;
    for (let i = 0; i < SIZE; i++) {
        const offset = i - (SIZE - 1) / 2;
        const letter = String(columns[i] ?? DEFAULT_COLUMNS[i]);
        ctx.fillText(letter, toPixel(offset), toPixel(-edge));
        ctx.fillText(letter, toPixel(offset), toPixel(edge));
        ctx.fillText(String(i + 1), toPixel(-edge), toPixel(offset));
        ctx.fillText(String(i + 1), toPixel(edge), toPixel(offset));
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 8;
    return texture;
}

/** A soft round blot for smoke. */
function softTexture(doc) {
    const size = 128;
    const { canvas, ctx } = canvas2d(doc, size);
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
    gradient.addColorStop(0.5, 'rgba(255, 255, 255, 0.55)');
    gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}

/** Diagonal stripes: a refused placement is hatched, not only red. */
function hatchTexture(doc) {
    const size = 64;
    const { canvas, ctx } = canvas2d(doc, size);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 7;
    for (let k = -size; k <= size * 2; k += 21) {
        ctx.beginPath();
        ctx.moveTo(k, 0);
        ctx.lineTo(k - size, size);
        ctx.stroke();
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}

/** Teak planks along the hull (x), with a darker seam between them. */
function plankTexture(doc) {
    const size = 128;
    const { canvas, ctx } = canvas2d(doc, size);
    const random = mulberry32(31);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    const rows = 8;
    const height = size / rows;
    for (let row = 0; row < rows; row++) {
        let x = -random() * size * 0.5;
        while (x < size) {
            const length = size * (0.35 + random() * 0.4);
            const tone = 0.82 + random() * 0.18;
            ctx.fillStyle = `rgb(${Math.round(255 * tone)}, ${Math.round(250 * tone)}, ${Math.round(242 * tone)})`;
            ctx.fillRect(x, row * height, length - 1.5, height - 1.5);
            x += length;
        }
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.wrapS = RepeatWrapping;
    texture.wrapT = RepeatWrapping;
    texture.repeat.set(2.2, 9);
    texture.anisotropy = 4;
    return texture;
}

/** Foam around a hull: a bright bow wave, side wash and a fading trail astern. */
function wakeTexture(doc) {
    const width = 256;
    const height = 96;
    const { canvas, ctx } = canvas2d(doc, width, height);
    const random = mulberry32(19);
    ctx.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 420; k++) {
        const t = random();
        // t = 0 at the stern edge, 1 at the bow.
        const x = t * width;
        const spread = (0.18 + (1 - t) * 0.3) * height;
        const y = height / 2 + (random() < 0.5 ? -1 : 1) * spread * (0.55 + random() * 0.45);
        const radius = 2 + random() * 5;
        const alpha = (0.05 + 0.12 * random()) * (0.35 + 0.65 * t ** 0.6);
        const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
        gradient.addColorStop(0, `rgba(255, 255, 255, ${alpha})`);
        gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = gradient;
        ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }
    const bow = ctx.createRadialGradient(width * 0.9, height / 2, 0, width * 0.9, height / 2, height * 0.42);
    bow.addColorStop(0, 'rgba(255, 255, 255, 0.5)');
    bow.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = bow;
    ctx.fillRect(0, 0, width, height);
    // The hull itself covers the middle; clear it so the foam rings the ship.
    ctx.globalCompositeOperation = 'destination-out';
    const hull = ctx.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, height * 0.3);
    hull.addColorStop(0, 'rgba(0, 0, 0, 0.9)');
    hull.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.save();
    ctx.scale(2.4, 1);
    ctx.fillStyle = hull;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}

/** An oil slick: a dark irregular blot with a faint rainbow sheen at its edge. */
function slickTexture(doc) {
    const size = 128;
    const { canvas, ctx } = canvas2d(doc, size);
    const random = mulberry32(5);
    for (let k = 0; k < 14; k++) {
        const x = size * (0.3 + random() * 0.4);
        const y = size * (0.3 + random() * 0.4);
        const radius = size * (0.14 + random() * 0.2);
        const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
        gradient.addColorStop(0, 'rgba(255, 255, 255, 0.5)');
        gradient.addColorStop(0.7, 'rgba(255, 255, 255, 0.28)');
        gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, size, size);
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}

/** A soft rounded square: the glow under the aimed cell. */
function cellGlowTexture(doc) {
    const size = 64;
    const { canvas, ctx } = canvas2d(doc, size);
    ctx.filter = 'blur(5px)';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.beginPath();
    ctx.roundRect(12, 12, size - 24, size - 24, 8);
    ctx.fill();
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}

/** A dim room with soft boxes for reflections on water and steel. */
function studioEnvironment(renderer) {
    const pmrem = new PMREMGenerator(renderer);
    const room = new Scene();
    const disposables = [];
    const roomGeometry = new BoxGeometry(24, 14, 24);
    const roomMaterial = new MeshBasicMaterial({ color: new Color(0.13, 0.15, 0.17), side: BackSide });
    disposables.push(roomGeometry, roomMaterial);
    room.add(new Mesh(roomGeometry, roomMaterial));
    const panel = (width, height, position, intensity) => {
        const geometry = new PlaneGeometry(width, height);
        const material = new MeshBasicMaterial({ color: new Color(intensity * 0.96, intensity, intensity * 1.04) });
        disposables.push(geometry, material);
        const mesh = new Mesh(geometry, material);
        mesh.position.set(...position);
        mesh.lookAt(0, 0, 0);
        room.add(mesh);
    };
    panel(12, 4, [0, 6.6, -2], 4.6);
    panel(4, 6, [-10, 3, 3], 2.2);
    panel(4, 6, [10, 3, -3], 1.6);
    panel(9, 2.5, [0, 2.5, 11], 1.3);
    const target = pmrem.fromScene(room, 0.04);
    disposables.forEach(item => item.dispose());
    pmrem.dispose();
    return target;
}

let supportCache = null;

export class BattleshipBoardRenderer {
    /** WebGL 2 is available (three.js needs it). Probed once per page. */
    static isSupported(doc = globalThis.document) {
        if (supportCache !== null) return supportCache;
        supportCache = false;
        if (typeof globalThis.WebGL2RenderingContext === 'undefined' || !doc?.createElement) return supportCache;
        try {
            const context = doc.createElement('canvas').getContext('webgl2');
            supportCache = Boolean(context);
            context?.getExtension('WEBGL_lose_context')?.loseContext();
        } catch {
            supportCache = false;
        }
        return supportCache;
    }

    /**
     * @param {HTMLElement} root - an empty container that the board fills
     * @param {Object} options - the BattleshipBoard options, plus:
     * @param {'own'|'enemy'} [options.side]
     * @param {'3d'|'top'} [options.view]
     * @param {string} [options.loadingLabel]
     * @param {() => void} [options.onReady] - the first frame is on screen
     */
    constructor(root, options) {
        this.root = root;
        this.options = options;
        this.rules = options.rules;
        this.side = options.side === 'enemy' ? 'enemy' : 'own';
        this.doc = root.ownerDocument || globalThis.document;
        this.size = this.rules.SIZE;
        this.cellCount = this.size * this.size;
        this.disposed = false;
        this.flat = false;
        this.ready = false;
        this.primed = false;
        this.needsRender = true;
        this.frame = null;
        this.state = {
            marks: null, ships: [], preview: null, lastIndex: null, pendingIndex: null,
            interactive: false, canTarget: null, dragging: false, revealed: false
        };
        this.markSnapshot = new Array(this.cellCount).fill(MARK.UNKNOWN);
        this.hoverIndex = null;
        this.focusVisible = false;
        this.ships = new Map();
        this.cellShip = new Map();
        this.markers = new Map();
        this.fires = new Map();
        this.effects = new Set();
        this.viewMode = options.view === 'top' ? 'top' : '3d';
        this.time = 0;

        this.container = this.doc.createElement('div');
        this.container.className = 'bs-board3d';
        this.container.dataset.side = this.side;
        this.a11y = this.doc.createElement('div');
        this.a11y.className = 'bs-board3d__a11y';
        this.container.append(this.a11y);
        root.replaceChildren(this.container);
        this.dom = new BattleshipBoard(this.a11y, options);
        this.grid = this.dom.grid;

        try {
            this.initScene();
        } catch (error) {
            console.warn('[Battleship] 3D board unavailable, using the flat board:', error);
            this.fallBack();
        }
    }

    get activeIndex() {
        return this.dom.activeIndex;
    }

    get cells() {
        return this.dom.cells;
    }

    // --- Setup ------------------------------------------------------------------------------

    initScene() {
        const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
        this.renderer = renderer;
        renderer.outputColorSpace = SRGBColorSpace;
        renderer.toneMapping = NeutralToneMapping;
        renderer.toneMappingExposure = 1;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = PCFShadowMap;
        renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
        this.canvas = renderer.domElement;
        this.canvas.className = 'bs-board3d__canvas';
        this.canvas.setAttribute('aria-hidden', 'true');
        this.container.prepend(this.canvas);
        this.container.classList.add('is-3d', 'is-loading');
        this.loader = this.doc.createElement('div');
        this.loader.className = 'bs-board3d__loading';
        this.loader.innerHTML = '<div class="app-loader app-loader--section" role="status"><div class="app-loader__indicator" aria-hidden="true"></div><span class="app-loader__label"></span></div>';
        this.loader.querySelector('.app-loader__label').textContent = this.options.loadingLabel || '';
        this.container.append(this.loader);

        this.motionQuery = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') || null;
        this.motion = !this.motionQuery?.matches;
        this.uniforms = { time: { value: 0 }, wave: { value: this.motion ? WAVE_AMPLITUDE : 0 } };

        this.scene = new Scene();
        this.environment = studioEnvironment(renderer);
        this.scene.environment = this.environment.texture;
        this.scene.environmentIntensity = 0.7;
        this.camera = new PerspectiveCamera(30, 1, 0.1, 200);
        this.view = { elevation: VIEW_ELEVATION[this.viewMode], target: new Vector3(0, 0, 0.25) };

        this.buildLights();
        this.buildMaterials();
        this.buildBoard();
        this.buildOverlays();

        this.raycaster = new Raycaster();
        this.waterPlane = new Plane(new Vector3(0, 1, 0), 0);
        this.bindInput();
        this.visible = true;
        this.resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.resize()) : null;
        this.resizeObserver?.observe(this.container);
        this.intersection = typeof IntersectionObserver === 'function'
            ? new IntersectionObserver(entries => {
                this.visible = entries[entries.length - 1].isIntersecting;
                if (this.visible) this.requestRender();
            })
            : null;
        this.intersection?.observe(this.container);
        this.resize();
        this.loop = this.loop.bind(this);
        this.warmUp();
        this.frame = requestAnimationFrame(this.loop);
    }

    /**
     * Compiles every material before the first frame, in parallel where the
     * browser can, so neither the first frame nor the first shot stalls. The
     * board renders once that is done (at most 5 s).
     */
    warmUp() {
        const extras = [];
        const add = (geometry, material) => {
            const mesh = new Mesh(geometry, material);
            mesh.visible = false;
            this.scene.add(mesh);
            extras.push(mesh);
        };
        const model = this.shipModels[2];
        ['solid', 'wreck', 'ghost', 'valid', 'invalid'].forEach(look => {
            SHIP_PARTS.forEach(part => add(model[part], this.shipMaterials[look][part]));
        });
        [...Object.values(this.effectMaterials), ...Object.values(this.fireMaterials), ...Object.values(this.decalMaterials)]
            .forEach(material => add(this.overlayGeometries.puff, material));
        [this.overlayMaterials.miss, this.overlayMaterials.clear, this.overlayMaterials.cross,
            this.overlayMaterials.previewValid, this.overlayMaterials.previewInvalid, this.overlayMaterials.aimGlow].forEach(material => add(this.overlayGeometries.fill, material));
        const finish = () => {
            if (this.ready || this.disposed || this.flat) return;
            clearTimeout(this.warmTimer);
            this.ready = true;
            extras.forEach(mesh => this.scene.remove(mesh));
            this.loader?.remove();
            this.loader = null;
            this.container.classList.remove('is-loading');
            this.requestRender();
            this.options.onReady?.();
        };
        this.warmTimer = setTimeout(finish, 5000);
        try {
            const compiling = this.renderer.compileAsync?.(this.scene, this.camera);
            if (compiling) compiling.then(finish, finish);
            else finish();
        } catch (error) {
            console.warn('[Battleship] shader warm-up failed', error);
            finish();
        }
    }

    buildLights() {
        this.scene.add(new HemisphereLight('#e2edf7', '#1b2128', 0.6));
        const key = new DirectionalLight('#fff3e2', 2.6);
        key.position.set(-5, 11, 7);
        key.castShadow = true;
        key.shadow.mapSize.set(1536, 1536);
        key.shadow.camera.left = -8.5;
        key.shadow.camera.right = 8.5;
        key.shadow.camera.top = 8.5;
        key.shadow.camera.bottom = -8.5;
        key.shadow.camera.near = 2;
        key.shadow.camera.far = 30;
        key.shadow.radius = 3;
        key.shadow.bias = -0.0005;
        key.shadow.normalBias = 0.02;
        this.scene.add(key);
        const fill = new DirectionalLight('#cfe0f2', 0.5);
        fill.position.set(7, 5, -6);
        this.scene.add(fill);
        const rim = new DirectionalLight('#9cc3ff', 0.55);
        rim.position.set(2, 3, -11);
        this.scene.add(rim);
        // Blasts light the water around them. The lights always exist (dark when
        // idle), so a shot never changes the light count and recompiles shaders.
        this.blastLights = [0, 1].map(() => {
            const light = new PointLight(PALETTE.blastLight, 0, 4.5, 1.6);
            light.position.set(0, -5, 0);
            this.scene.add(light);
            return { light, until: 0 };
        });
        this.nextBlastLight = 0;
    }

    buildMaterials() {
        this.textures = {
            ripple: rippleTexture(this.doc),
            labels: labelTexture(this.doc, this.options.columns || DEFAULT_COLUMNS),
            soft: softTexture(this.doc),
            hatch: hatchTexture(this.doc),
            planks: plankTexture(this.doc),
            wake: wakeTexture(this.doc),
            slick: slickTexture(this.doc),
            cellGlow: cellGlowTexture(this.doc)
        };
        const sea = new MeshPhysicalMaterial({
            color: new Color(this.side === 'enemy' ? PALETTE.seaEnemy : PALETTE.seaOwn),
            roughness: 0.34,
            metalness: 0,
            clearcoat: 0.45,
            clearcoatRoughness: 0.2,
            envMapIntensity: 0.34,
            normalMap: this.textures.ripple,
            normalScale: new Vector2(0.14, 0.14)
        });
        sea.onBeforeCompile = shader => this.patchSea(shader);
        sea.customProgramCacheKey = () => 'battleship-sea';
        this.materials = {
            sea,
            labels: new MeshBasicMaterial({ map: this.textures.labels, transparent: true, depthWrite: false, depthTest: false, toneMapped: false }),
            buoy: new MeshStandardMaterial({ color: new Color(PALETTE.buoy), roughness: 0.45, metalness: 0.1 }),
            buoyBand: new MeshStandardMaterial({ color: new Color(PALETTE.buoyBand), roughness: 0.6, metalness: 0.3 }),
            buoyLamp: new MeshBasicMaterial({ color: new Color(PALETTE.buoyLamp), toneMapped: false }),
            buoyHalo: new MeshBasicMaterial({
                map: this.textures.soft, color: new Color(PALETTE.buoyLamp), transparent: true, opacity: 0.6,
                blending: AdditiveBlending, depthWrite: false, toneMapped: false
            })
        };
        // Open water fades into the page past the field.
        this.materials.sea.transparent = true;
        const lit = (color, roughness, metalness) => new MeshStandardMaterial({ color: new Color(color), roughness, metalness });
        const see = (color, opacity) => new MeshStandardMaterial({ color: new Color(color), roughness: 0.6, metalness: 0.05, transparent: true, opacity });
        const ghost = see(PALETTE.ghost, 0.42);
        const valid = see(PALETTE.preview, 0.62);
        const invalid = see(PALETTE.danger, 0.62);
        const same = material => Object.fromEntries(SHIP_PARTS.map(part => [part, material]));
        const planked = (color, roughness) => {
            const material = lit(color, roughness, 0);
            material.map = this.textures.planks;
            return material;
        };
        const glass = (color, glow) => new MeshPhysicalMaterial({
            color: new Color(color), roughness: 0.12, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05,
            emissive: new Color(glow), emissiveIntensity: 0.35
        });
        this.shipMaterials = {
            solid: {
                hull: new MeshPhysicalMaterial({ color: new Color(PALETTE.hull), roughness: 0.42, metalness: 0.45, clearcoat: 0.35, clearcoatRoughness: 0.3 }),
                boot: lit(PALETTE.boot, 0.6, 0.2),
                deck: planked(PALETTE.deck, 0.72),
                structure: lit(PALETTE.structure, 0.42, 0.22),
                metal: lit(PALETTE.metal, 0.4, 0.6),
                glass: glass(PALETTE.glass, PALETTE.glassGlow)
            },
            wreck: {
                hull: lit(PALETTE.wreckHull, 0.85, 0.2),
                boot: lit(PALETTE.wreckBoot, 0.9, 0.1),
                deck: planked(PALETTE.wreckDeck, 0.95),
                structure: lit(PALETTE.wreckStructure, 0.85, 0.15),
                metal: lit(PALETTE.wreckMetal, 0.8, 0.3),
                glass: lit(PALETTE.wreckGlass, 0.7, 0.2)
            },
            ghost: same(ghost),
            valid: same(valid),
            invalid: same(invalid)
        };
        this.shipModels = createShipModels();
        const glow = color => new MeshBasicMaterial({
            color: new Color(color), transparent: true, opacity: 0.9, blending: AdditiveBlending, depthWrite: false, toneMapped: false
        });
        // Templates; every effect animates its own clones.
        this.effectMaterials = {
            foam: new MeshBasicMaterial({ color: new Color(PALETTE.foam), transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false }),
            smoke: new MeshBasicMaterial({ map: this.textures.soft, color: new Color(PALETTE.smoke), transparent: true, opacity: 0.7, depthWrite: false }),
            flash: glow(PALETTE.flameCore),
            flame: glow(PALETTE.flame),
            flameCore: glow(PALETTE.flameCore),
            streak: glow('#fff1d0'),
            spark: glow(PALETTE.spark),
            tracer: new MeshBasicMaterial({
                map: this.textures.soft, color: new Color(PALETTE.tracer), transparent: true, opacity: 0.9,
                blending: AdditiveBlending, depthWrite: false, toneMapped: false
            }),
            mist: new MeshBasicMaterial({ map: this.textures.soft, color: new Color(PALETTE.foam), transparent: true, opacity: 0.6, depthWrite: false }),
            fireball: new MeshBasicMaterial({ map: this.textures.soft, color: new Color(PALETTE.flameCore), transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false }),
            debris: new MeshStandardMaterial({ color: new Color(PALETTE.debris), roughness: 0.7, metalness: 0.3 })
        };
        const onTop = color => {
            const material = glow(color);
            material.depthTest = false;
            return material;
        };
        this.fireMaterials = { flame: onTop(PALETTE.flame), core: onTop(PALETTE.flameCore) };
        this.decalMaterials = {
            wake: new MeshBasicMaterial({ map: this.textures.wake, color: new Color(PALETTE.foam), transparent: true, opacity: 0.75, depthWrite: false, toneMapped: false }),
            slick: new MeshBasicMaterial({ map: this.textures.slick, color: new Color(PALETTE.slick), transparent: true, opacity: 0, depthWrite: false })
        };
    }

    /** Swell, ripple normals and the grid lines, painted on the water itself. */
    patchSea(shader) {
        shader.uniforms.uBsTime = this.uniforms.time;
        shader.uniforms.uBsWave = this.uniforms.wave;
        shader.uniforms.uBsLine = { value: new Color(PALETTE.gridLine) };
        shader.uniforms.uBsLineAlpha = { value: this.side === 'enemy' ? 0.24 : 0.18 };
        shader.uniforms.uBsFoam = { value: new Color(PALETTE.foam) };
        const half = (SIZE / 2).toFixed(1);
        const span = SIZE.toFixed(1);
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>\nuniform float uBsTime;\nuniform float uBsWave;\nvarying vec2 vBsBoard;\n${WAVE_GLSL}`)
            .replace('#include <beginnormal_vertex>', [
                'vec2 bsSlope = bsWaveSlope(position.xz, uBsTime) * uBsWave;',
                'vec3 objectNormal = normalize(vec3(-bsSlope.x, 1.0, -bsSlope.y));',
                '#ifdef USE_TANGENT',
                'vec3 objectTangent = vec3(tangent.xyz);',
                '#endif'
            ].join('\n'))
            .replace('#include <begin_vertex>', [
                'vec3 transformed = vec3(position);',
                'transformed.y += bsWaveHeight(position.xz, uBsTime) * uBsWave;',
                'vBsBoard = position.xz;'
            ].join('\n'));
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>\nuniform vec3 uBsLine;\nuniform float uBsLineAlpha;\nuniform vec3 uBsFoam;\nuniform float uBsTime;\nuniform float uBsWave;\nvarying vec2 vBsBoard;\n${WAVE_HEIGHT_GLSL}`)
            .replace('#include <color_fragment>', [
                '#include <color_fragment>',
                `vec2 bsCell = vBsBoard + ${half};`,
                'vec2 bsEdge = abs(bsCell - floor(bsCell + 0.5));',
                'vec2 bsWidth = fwidth(bsCell);',
                'vec2 bsLines = 1.0 - smoothstep(bsWidth * 0.55, bsWidth * 1.5 + 0.01, bsEdge);',
                `float bsInside = step(-0.03, bsCell.x) * step(bsCell.x, ${span} + 0.03) * step(-0.03, bsCell.y) * step(bsCell.y, ${span} + 0.03);`,
                'float bsLine = max(bsLines.x, bsLines.y) * bsInside * uBsLineAlpha;',
                // The field is lit like a projection on the water; the sea around it runs
                // dark and deep, then fades into the page.
                `vec2 bsOut = max(abs(vBsBoard) - ${half}, 0.0);`,
                'float bsAway = length(bsOut);',
                'diffuseColor.rgb *= mix(1.08, 0.5, smoothstep(0.0, 3.5, bsAway));',
                `float bsBorder = abs(max(abs(vBsBoard.x), abs(vBsBoard.y)) - ${half});`,
                'float bsRing = 1.0 - smoothstep(fwidth(bsBorder) * 0.8, fwidth(bsBorder) * 2.5 + 0.015, bsBorder);',
                'float bsSwell = 0.5 + 0.5 * bsWaveHeight(vBsBoard, uBsTime) * step(0.0001, uBsWave);',
                'diffuseColor.rgb = mix(diffuseColor.rgb, uBsLine, bsLine);',
                'diffuseColor.rgb = mix(diffuseColor.rgb, uBsLine, bsRing * (0.55 + 0.25 * bsSwell));',
                'bsLine = max(bsLine, bsRing * 0.8);',
                'diffuseColor.a *= 1.0 - smoothstep(0.7, 2.1, bsAway);'
            ].join('\n'))
            .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uBsLine * bsLine * 0.2;');
    }

    buildBoard() {
        this.board = new Group();
        this.scene.add(this.board);
        this.disposables = [];

        const labelGeometry = lay(new PlaneGeometry(FRAME_OUTER, FRAME_OUTER));
        const labels = new Mesh(labelGeometry, this.materials.labels);
        labels.position.y = LABEL_Y;
        labels.renderOrder = 2;
        this.board.add(labels);
        this.disposables.push(labelGeometry);

        const seaGeometry = lay(new PlaneGeometry(SEA_SPAN, SEA_SPAN, 120, 120));
        const sea = new Mesh(seaGeometry, this.materials.sea);
        sea.receiveShadow = true;
        sea.renderOrder = -1;
        this.board.add(sea);
        this.sea = sea;
        this.disposables.push(seaGeometry);

        this.buildBuoys();

        this.shipLayer = new Group();
        this.markerLayer = new Group();
        this.effectLayer = new Group();
        this.scene.add(this.shipLayer, this.markerLayer, this.effectLayer);
    }

    /** Buoys mark the field's corners and the middle of each side; their lamps blink in turn. */
    buildBuoys() {
        const float = new CylinderGeometry(0.1, 0.13, 0.16, 16);
        float.translate(0, 0.02, 0);
        const band = new CylinderGeometry(0.104, 0.112, 0.05, 16);
        band.translate(0, 0.02, 0);
        const post = new CylinderGeometry(0.018, 0.03, 0.26, 8);
        post.translate(0, 0.23, 0);
        const lamp = new SphereGeometry(0.035, 12, 8);
        lamp.translate(0, 0.38, 0);
        const halo = new PlaneGeometry(0.5, 0.5);
        this.disposables.push(float, band, post, lamp, halo);
        const corner = SIZE / 2 + 0.35;
        const middle = SIZE / 2 + 0.75;
        const spots = [
            [-corner, -corner], [corner, -corner], [corner, corner], [-corner, corner],
            [0, -middle], [middle, 0], [0, middle], [-middle, 0]
        ];
        this.buoys = spots.map(([x, z], index) => {
            const group = new Group();
            group.position.set(x, 0, z);
            const parts = [[float, this.materials.buoy], [band, this.materials.buoyBand], [post, this.materials.buoyBand]];
            parts.forEach(([geometry, material]) => {
                const mesh = new Mesh(geometry, material);
                mesh.castShadow = true;
                group.add(mesh);
            });
            group.add(new Mesh(lamp, this.materials.buoyLamp));
            const glow = new Mesh(halo, this.materials.buoyHalo.clone());
            glow.position.y = 0.38;
            glow.renderOrder = 6;
            group.add(glow);
            this.board.add(group);
            return { group, glow, x, z, phase: index * 0.37 };
        });
    }

    stepBuoys() {
        const amplitude = this.uniforms.wave.value;
        const t = this.time;
        this.buoys.forEach(buoy => {
            const slope = waveSlope(buoy.x, buoy.z, t);
            buoy.group.position.y = waveHeight(buoy.x, buoy.z, t) * amplitude;
            buoy.group.rotation.set(slope.z * amplitude * 4, 0, -slope.x * amplitude * 4);
            const blink = this.motion ? ((t * 0.55 + buoy.phase) % 1 < 0.18 ? 1 : 0.25) : 0.6;
            buoy.glow.material.opacity = 0.75 * blink;
            buoy.glow.quaternion.copy(this.camera.quaternion);
        });
    }

    buildOverlays() {
        const cone = (radius, height) => {
            const geometry = new CylinderGeometry(0, radius, height, 10, 1, true);
            geometry.translate(0, height / 2, 0);
            return geometry;
        };
        const column = new CylinderGeometry(0.07, 0.11, 1, 14, 1, true);
        column.translate(0, 0.5, 0);
        const streak = new CylinderGeometry(0.014, 0.005, 1, 6);
        streak.translate(0, 0.5, 0);
        this.overlayGeometries = {
            fill: lay(new PlaneGeometry(0.94, 0.94)),
            ring: lay(new RingGeometry(0.38, 0.45, 48)),
            reticleRing: lay(new RingGeometry(0.26, 0.305, 48)),
            reticleTicks: lay(new ShapeGeometry(tickShapes(0.33, 0.45, 0.05))),
            reticleDot: lay(new CircleGeometry(0.04, 16)),
            brackets: lay(new ShapeGeometry(bracketShapes(0.9, 0.24, 0.055))),
            missDot: new CylinderGeometry(0.1, 0.1, 0.03, 24),
            clearDot: lay(new CircleGeometry(0.055, 20)),
            cross: lay(new ShapeGeometry(crossShape(0.68, 0.12))),
            foamRing: lay(new RingGeometry(0.2, 0.26, 40)),
            column,
            droplet: new SphereGeometry(0.028, 8, 6),
            debris: new BoxGeometry(0.05, 0.032, 0.065),
            flash: new SphereGeometry(1, 20, 14),
            puff: new PlaneGeometry(1, 1),
            flame: cone(0.12, 0.36),
            flameCore: cone(0.07, 0.22),
            streak,
            decal: lay(new PlaneGeometry(1, 1))
        };
        const flat = (color, opacity) => new MeshBasicMaterial({ color: new Color(color), transparent: true, opacity, depthWrite: false, toneMapped: false });
        this.overlayMaterials = {
            last: flat(PALETTE.marker, 0.85),
            reticle: flat(PALETTE.marker, 0.95),
            pending: flat(PALETTE.marker, 0.95),
            cursor: flat(PALETTE.marker, 0.95),
            aimGlow: new MeshBasicMaterial({
                map: this.textures.cellGlow, color: new Color(PALETTE.marker), transparent: true, opacity: 0.22,
                blending: AdditiveBlending, depthWrite: false, toneMapped: false
            }),
            previewValid: flat(PALETTE.preview, 0.2),
            previewInvalid: new MeshBasicMaterial({
                map: this.textures.hatch, color: new Color(PALETTE.danger), transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false
            }),
            miss: new MeshStandardMaterial({ color: new Color(PALETTE.miss), roughness: 0.45, metalness: 0 }),
            clear: flat(PALETTE.clear, 0.75),
            // Crosses are drawn over everything: a hit stays readable behind a tall ship.
            cross: new MeshBasicMaterial({
                color: new Color(PALETTE.danger), transparent: true, opacity: 0.97, depthTest: false, depthWrite: false, toneMapped: false
            })
        };
        const g = this.overlayGeometries;
        const m = this.overlayMaterials;
        const sight = material => {
            const group = new Group();
            [g.reticleRing, g.reticleTicks, g.reticleDot].forEach(geometry => {
                const mesh = new Mesh(geometry, material);
                mesh.renderOrder = 4;
                group.add(mesh);
            });
            group.visible = false;
            this.board.add(group);
            return group;
        };
        const make = (geometry, material, order) => {
            const mesh = new Mesh(geometry, material);
            mesh.renderOrder = order;
            mesh.visible = false;
            this.board.add(mesh);
            return mesh;
        };
        this.overlays = {
            last: make(g.ring, m.last, 3),
            reticle: sight(m.reticle),
            pending: sight(m.pending),
            cursor: make(g.brackets, m.cursor, 5),
            aimGlow: make(g.fill, m.aimGlow, 3)
        };
        this.aim = { target: new Vector3(), pop: 1 };
        this.previewCells = [];
        this.previewShip = null;
    }

    // --- Board state ---------------------------------------------------------------------------

    /**
     * Same state as BattleshipBoard.update, plus `dragging` and `revealed`.
     * @param {Object} state
     */
    update(state = {}) {
        this.dom.update(state);
        this.state = {
            marks: typeof state.marks === 'string' ? state.marks : null,
            ships: Array.isArray(state.ships) ? state.ships : [],
            preview: state.preview || null,
            lastIndex: Number.isInteger(state.lastIndex) ? state.lastIndex : null,
            pendingIndex: Number.isInteger(state.pendingIndex) ? state.pendingIndex : null,
            interactive: Boolean(state.interactive),
            canTarget: typeof state.canTarget === 'function' ? state.canTarget : null,
            dragging: Boolean(state.dragging),
            revealed: Boolean(state.revealed)
        };
        if (this.flat || !this.scene) return;
        this.syncShips();
        this.syncMarks();
        this.syncPreview();
        this.refreshOverlays();
        this.primed = true;
    }

    markAt(index) {
        return this.state.marks?.[index] || MARK.UNKNOWN;
    }

    syncShips() {
        const wanted = new Map();
        this.state.ships.forEach(raw => {
            const ship = this.rules.normalizeShip(raw);
            if (ship) wanted.set(shipKey(ship), ship);
        });
        this.ships.forEach((entry, key) => {
            if (wanted.has(key)) return;
            this.shipLayer.remove(entry.root);
            entry.slick.material.dispose();
            this.ships.delete(key);
        });
        this.cellShip = new Map();
        wanted.forEach((ship, key) => {
            const cells = this.rules.shipCells(ship);
            const sunk = Boolean(this.state.marks) && cells.every(index => this.markAt(index) === MARK.SUNK);
            const look = sunk ? 'wreck' : this.side === 'enemy' && this.state.revealed ? 'ghost' : 'solid';
            let entry = this.ships.get(key);
            if (!entry) {
                entry = this.createShip(ship, key, look);
                // A ship already down when the board first draws it lies low at once;
                // one sunk by a shot just now goes down from afloat.
                entry.sinkValue = sunk && !this.primed ? 1 : 0;
                entry.appear = this.primed && look === 'ghost' ? 0 : 1;
                this.ships.set(key, entry);
            } else if (entry.look !== look) {
                this.setShipLook(entry, look);
            }
            // A ship that goes down while the board watches sinks in a chain of blasts.
            if (sunk && entry.sinkTarget === 0 && this.primed && this.motion) this.addEffect(this.sinkEffect(entry, cells));
            entry.sinkTarget = sunk ? 1 : 0;
            entry.cells = cells;
            cells.forEach(index => this.cellShip.set(index, entry));
        });
    }

    createShip(ship, key, look) {
        const model = this.shipModels[ship.length];
        const root = new Group();
        const body = new Group();
        root.add(body);
        const meshes = SHIP_PARTS.map(part => {
            const mesh = new Mesh(model[part], this.shipMaterials[look][part]);
            mesh.castShadow = look !== 'ghost';
            mesh.receiveShadow = look !== 'ghost';
            mesh.userData.shipKey = key;
            body.add(mesh);
            return mesh;
        });
        const pose = shipPose(ship, this.size);
        root.position.set(pose.x, 0, pose.z);
        root.rotation.y = pose.rotationY;
        // Foam around a ship afloat, an oil slick around a wreck; neither rolls with the hull.
        const wake = new Mesh(this.overlayGeometries.decal, this.decalMaterials.wake);
        wake.scale.set(SHIP_LENGTH[ship.length] + 0.55, 1, 0.8);
        wake.renderOrder = 1;
        const slick = new Mesh(this.overlayGeometries.decal, this.decalMaterials.slick.clone());
        slick.scale.set(SHIP_LENGTH[ship.length] + 0.7, 1, 1.05);
        slick.renderOrder = 1;
        root.add(wake, slick);
        this.shipLayer.add(root);
        const random = mulberry32(hashString(key));
        return {
            key,
            ship,
            root,
            body,
            wake,
            slick,
            meshes,
            look,
            pose,
            cells: [],
            lift: 0,
            phase: random() * Math.PI * 2,
            rollSign: random() < 0.5 ? -1 : 1,
            pitchSign: random() < 0.5 ? -1 : 1,
            sinkValue: 0,
            sinkTarget: 0,
            appear: 1
        };
    }

    setShipLook(entry, look) {
        entry.look = look;
        entry.meshes.forEach((mesh, index) => {
            mesh.material = this.shipMaterials[look][SHIP_PARTS[index]];
            mesh.castShadow = look !== 'ghost';
            mesh.receiveShadow = look !== 'ghost';
        });
    }

    syncMarks() {
        for (let index = 0; index < this.cellCount; index++) {
            const mark = this.markAt(index);
            const previous = this.markSnapshot[index];
            if (mark === previous) continue;
            this.markSnapshot[index] = mark;
            // Only a shot into unknown water is news; neighbours of a sunk ship and
            // its other decks change in the same snapshot without a shot of their own.
            const fresh = this.primed && previous === MARK.UNKNOWN && (mark === MARK.MISS || mark === MARK.HIT || mark === MARK.SUNK);
            this.setMarker(index, mark, fresh && this.motion);
            if (fresh) this.playImpact(index, mark);
        }
        this.fires.forEach((fire, index) => {
            if (this.markAt(index) !== MARK.HIT) this.stopFire(index);
        });
        for (let index = 0; index < this.cellCount; index++) {
            if (this.markAt(index) === MARK.HIT && !this.fires.has(index)) this.startFire(index);
        }
    }

    setMarker(index, mark, delayed) {
        const current = this.markers.get(index);
        if (current) {
            this.markerLayer.remove(current.mesh);
            this.markers.delete(index);
        }
        const g = this.overlayGeometries;
        const m = this.overlayMaterials;
        let mesh = null;
        let kind = null;
        if (mark === MARK.MISS) {
            mesh = new Mesh(g.missDot, m.miss);
            kind = 'miss';
        } else if (mark === MARK.CLEAR) {
            mesh = new Mesh(g.clearDot, m.clear);
            mesh.renderOrder = 2;
            kind = 'clear';
        } else if (mark === MARK.HIT || mark === MARK.SUNK) {
            mesh = new Mesh(g.cross, m.cross);
            mesh.renderOrder = 20;
            kind = 'cross';
        }
        if (!mesh) return;
        const { x, z } = cellCenter(index, this.size);
        mesh.position.set(x, OVERLAY_Y, z);
        mesh.visible = !delayed;
        this.markerLayer.add(mesh);
        this.markers.set(index, { mesh, kind, x, z });
        this.placeMarker(index, this.markers.get(index));
    }

    startFire(index) {
        const g = this.overlayGeometries;
        const e = this.effectMaterials;
        const group = new Group();
        // Flames burn over the cross (both skip the depth test), so a hit reads as
        // a red cross on fire; the smoke stays behind ships like any object.
        const flame = new Mesh(g.flame, this.fireMaterials.flame);
        const core = new Mesh(g.flameCore, this.fireMaterials.core);
        flame.renderOrder = 21;
        core.renderOrder = 22;
        const puffs = [0, 1, 2].map(() => {
            const puff = new Mesh(g.puff, e.smoke.clone());
            puff.renderOrder = 23;
            group.add(puff);
            return puff;
        });
        group.add(flame, core);
        const { x, z } = cellCenter(index, this.size);
        group.position.set(x, 0, z);
        this.effectLayer.add(group);
        this.fires.set(index, { group, flame, core, puffs, seed: (index * 0.618) % 1 });
    }

    stopFire(index) {
        const fire = this.fires.get(index);
        if (!fire) return;
        this.effectLayer.remove(fire.group);
        fire.puffs.forEach(puff => puff.material.dispose());
        this.fires.delete(index);
    }

    syncPreview() {
        const preview = this.state.preview;
        const cells = preview?.cells || [];
        const g = this.overlayGeometries;
        const m = this.overlayMaterials;
        while (this.previewCells.length < cells.length) {
            const mesh = new Mesh(g.fill, m.previewValid);
            mesh.renderOrder = 2;
            mesh.visible = false;
            this.board.add(mesh);
            this.previewCells.push(mesh);
        }
        this.previewCells.forEach((mesh, index) => {
            if (index >= cells.length) {
                mesh.visible = false;
                return;
            }
            mesh.material = preview.valid ? m.previewValid : m.previewInvalid;
            this.placeAt(mesh, cells[index], OVERLAY_Y - 0.006);
        });
        const ship = preview ? shipFromCells(cells, this.size) : null;
        if (!ship || ship.length > 4) {
            if (this.previewShip) this.previewShip.root.visible = false;
            return;
        }
        let entry = this.previewShip;
        if (!entry || entry.ship.length !== ship.length) {
            if (entry) {
                this.shipLayer.remove(entry.root);
                entry.slick.material.dispose();
            }
            entry = this.createShip(ship, 'preview', 'ghost');
            entry.meshes.forEach(mesh => {
                mesh.userData.shipKey = null;
                mesh.castShadow = false;
                mesh.receiveShadow = false;
            });
            entry.lift = PREVIEW_LIFT;
            this.previewShip = entry;
        }
        entry.ship = ship;
        entry.pose = shipPose(ship, this.size);
        entry.root.position.set(entry.pose.x, 0, entry.pose.z);
        entry.root.rotation.y = entry.pose.rotationY;
        const material = this.shipMaterials[preview.valid ? 'valid' : 'invalid'].hull;
        entry.meshes.forEach(mesh => { mesh.material = material; });
        entry.root.visible = true;
        this.poseShip(entry, 0);
    }

    placeAt(object, index, y = OVERLAY_Y) {
        if (index === null || index === undefined || !this.rules.isIndex(index)) {
            object.visible = false;
            return;
        }
        const { x, z } = cellCenter(index, this.size);
        object.position.set(x, y, z);
        object.visible = true;
    }

    targetable(index) {
        if (index === null || !this.state.interactive) return false;
        return this.state.canTarget ? this.state.canTarget(index) : true;
    }

    refreshOverlays() {
        if (this.flat || !this.overlays) return;
        const state = this.state;
        this.placeAt(this.overlays.last, state.lastIndex, OVERLAY_Y - 0.002);
        this.placeAt(this.overlays.pending, state.pendingIndex, OVERLAY_Y + 0.004);
        const aim = this.side === 'enemy' && state.pendingIndex === null && this.targetable(this.hoverIndex) ? this.hoverIndex : null;
        // The sight glides from cell to cell and pops in when it appears.
        const reticle = this.overlays.reticle;
        const wasVisible = reticle.visible;
        const shown = reticle.position.clone();
        this.placeAt(reticle, aim, OVERLAY_Y + 0.004);
        if (reticle.visible) {
            this.aim.target.copy(reticle.position);
            if (wasVisible && this.motion) reticle.position.copy(shown);
            else this.aim.pop = this.motion ? 0 : 1;
        }
        this.overlays.aimGlow.visible = reticle.visible;
        this.placeAt(this.overlays.cursor, this.focusVisible ? this.dom.activeIndex : null, OVERLAY_Y + 0.006);
        this.updateCursorStyle();
        this.requestRender();
    }

    updateCursorStyle() {
        const state = this.state;
        let cursor = '';
        if (state.dragging) cursor = 'grabbing';
        else if (state.interactive && this.hoverIndex !== null) {
            if (this.side === 'enemy') cursor = this.targetable(this.hoverIndex) ? 'crosshair' : '';
            else cursor = this.cellShip.has(this.hoverIndex) && !state.preview ? 'grab' : 'pointer';
        }
        if (this.canvas && this.canvas.style.cursor !== cursor) this.canvas.style.cursor = cursor;
    }

    // --- Shots ----------------------------------------------------------------------------------

    playImpact(index, mark) {
        const { x, z } = cellCenter(index, this.size);
        const marker = this.markers.get(index);
        const reveal = () => { if (marker && this.markers.get(index) === marker) marker.mesh.visible = true; };
        if (!this.motion) {
            reveal();
            this.addEffect(this.pulseEffect(x, z));
            return;
        }
        const entry = this.cellShip.get(index);
        const height = entry ? SHIP_DECK[entry.ship.length] : 0.02;
        this.addEffect(this.shellEffect(x, z, height));
        this.addEffect(mark === MARK.MISS ? this.splashEffect(x, z, reveal) : this.blastEffect(x, z, height, mark === MARK.SUNK, reveal));
    }

    addEffect(effect) {
        effect.start = null;
        this.effects.add(effect);
        this.requestRender();
    }

    /** One group per effect; clones of the template materials so each fades alone. */
    effectGroup(x, z) {
        const group = new Group();
        group.position.set(x, 0, z);
        this.effectLayer.add(group);
        const materials = [];
        const mesh = (geometry, template, order = 7) => {
            const material = template.clone();
            materials.push(material);
            const item = new Mesh(geometry, material);
            item.renderOrder = order;
            group.add(item);
            return item;
        };
        const dispose = () => {
            this.effectLayer.remove(group);
            materials.forEach(material => material.dispose());
        };
        return { group, mesh, dispose };
    }

    streakEffect(x, z, height) {
        const { mesh, dispose } = this.effectGroup(x, z);
        const shell = mesh(this.overlayGeometries.streak, this.effectMaterials.streak, 11);
        shell.rotation.z = 0.18;
        const top = 3.2;
        return {
            update: elapsed => {
                const t = clamp01(elapsed / IMPACT_DELAY_MS);
                const tip = top + (height - top) * t;
                shell.position.set(-Math.sin(0.18) * (tip - height), tip, 0);
                shell.scale.set(1, 0.9 + t * 0.5, 1);
                shell.material.opacity = 0.9 * (1 - t * 0.4);
                shell.visible = t < 1;
                return t < 1;
            },
            dispose
        };
    }

    /**
     * The shell's flight: an arc from beyond the board's edge with a glowing
     * trail. Shots at the enemy come from the viewer's side, shots at the own
     * fleet from the far side.
     */
    shellEffect(x, z, height) {
        const { group, mesh, dispose } = this.effectGroup(0, 0);
        group.position.set(0, 0, 0);
        const g = this.overlayGeometries;
        const e = this.effectMaterials;
        const from = this.side === 'enemy' ? 1 : -1;
        const start = new Vector3(x * 0.6 + 1.2, 1.6, z + from * 8.5);
        const end = new Vector3(x, height, z);
        const arc = 2.6;
        const head = mesh(g.puff, e.tracer, 12);
        const trail = Array.from({ length: 9 }, () => mesh(g.puff, e.tracer, 11));
        const point = (t, target) => target.copy(start).lerp(end, t).setY(start.y + (end.y - start.y) * t + Math.sin(Math.PI * t) * arc * (1 - t * 0.35));
        return {
            update: elapsed => {
                const t = clamp01(elapsed / IMPACT_DELAY_MS);
                const flying = t < 1;
                head.visible = flying;
                if (flying) {
                    point(t, head.position);
                    head.scale.setScalar(0.22);
                    head.quaternion.copy(this.camera.quaternion);
                }
                const fade = clamp01((elapsed - IMPACT_DELAY_MS) / 160);
                trail.forEach((puff, k) => {
                    const at = t - (k + 1) * 0.045;
                    puff.visible = at > 0 && fade < 1;
                    if (!puff.visible) return;
                    point(at, puff.position);
                    puff.scale.setScalar(0.17 * (1 - k / trail.length));
                    puff.quaternion.copy(this.camera.quaternion);
                    puff.material.opacity = 0.75 * (1 - k / trail.length) * (1 - fade);
                });
                return elapsed < IMPACT_DELAY_MS + 160;
            },
            dispose
        };
    }

    /** Lights a short orange flash at a point, from the pool of two lights. */
    flashLight(x, y, z, strength, duration) {
        const slot = this.blastLights[this.nextBlastLight];
        this.nextBlastLight = (this.nextBlastLight + 1) % this.blastLights.length;
        slot.light.position.set(x, y, z);
        slot.start = null;
        slot.peak = strength;
        slot.duration = duration;
        slot.active = true;
        this.requestRender();
    }

    stepLights(now) {
        let busy = false;
        this.blastLights.forEach(slot => {
            if (!slot.active) return;
            if (slot.start === null) slot.start = now;
            const t = clamp01((now - slot.start) / slot.duration);
            slot.light.intensity = slot.peak * (1 - t) ** 2;
            if (t >= 1) {
                slot.active = false;
                slot.light.intensity = 0;
            } else {
                busy = true;
            }
        });
        return busy;
    }

    /**
     * A ship going down: blasts run along its hull, a column of smoke rises and
     * bubbles break the surface where it settles.
     */
    sinkEffect(entry, cells) {
        const { group, mesh, dispose } = this.effectGroup(entry.pose.x, entry.pose.z);
        const g = this.overlayGeometries;
        const e = this.effectMaterials;
        const random = mulberry32(hashString(entry.key) + 77);
        const order = [...cells].sort(() => random() - 0.5);
        const blasts = order.map((index, k) => ({ index, at: IMPACT_DELAY_MS + 260 + k * 190, done: false }));
        const column = Array.from({ length: 12 }, (_, k) => {
            const puff = mesh(g.puff, e.smoke, 10);
            puff.userData.delay = 400 + k * 170;
            puff.userData.drift = new Vector3((random() - 0.5) * 0.6, 1.4 + random() * 0.8, (random() - 0.5) * 0.6);
            puff.visible = false;
            return puff;
        });
        const bubbles = [0, 1, 2, 3].map(k => {
            const ring = mesh(g.foamRing, e.foam, 6);
            ring.userData.delay = 1300 + k * 380;
            ring.userData.offset = (k - 1.5) * 0.35;
            ring.visible = false;
            return ring;
        });
        const soot = new Color(PALETTE.soot);
        return {
            update: elapsed => {
                blasts.forEach(blast => {
                    if (blast.done || elapsed < blast.at) return;
                    blast.done = true;
                    const { x, z } = cellCenter(blast.index, this.size);
                    this.addEffect(this.blastEffect(x, z, SHIP_DECK[entry.ship.length] * 0.7, false, () => {}, { immediate: true, scale: 0.75 }));
                });
                column.forEach(puff => {
                    const p = clamp01((elapsed - puff.userData.delay) / 2400);
                    puff.visible = p > 0 && p < 1;
                    if (!puff.visible) return;
                    const d = puff.userData.drift;
                    puff.position.set(d.x * p, 0.25 + d.y * p, d.z * p);
                    puff.scale.setScalar(0.35 + easeOut(p) * 1.1);
                    puff.quaternion.copy(this.camera.quaternion);
                    puff.material.color.copy(soot);
                    puff.material.opacity = 0.6 * Math.sin(Math.PI * p);
                });
                const along = entry.pose.bow;
                bubbles.forEach(ring => {
                    const b = clamp01((elapsed - ring.userData.delay) / 900);
                    ring.visible = b > 0 && b < 1;
                    ring.position.set(along.x * ring.userData.offset, OVERLAY_Y - 0.006, along.z * ring.userData.offset);
                    ring.scale.setScalar(0.3 + easeOut(b) * 1.3);
                    ring.material.opacity = 0.6 * (1 - b);
                });
                group.visible = true;
                return elapsed < 400 + column.length * 170 + 2400;
            },
            dispose
        };
    }

    splashEffect(x, z, reveal) {
        const { mesh, dispose } = this.effectGroup(x, z);
        const g = this.overlayGeometries;
        const e = this.effectMaterials;
        const rings = [0, 1].map(() => mesh(g.foamRing, e.foam, 6));
        const column = mesh(g.column, e.foam, 7);
        const random = mulberry32(Math.floor(x * 97 + z * 13 + 1000));
        const drops = Array.from({ length: 22 }, () => {
            const drop = mesh(g.droplet, e.foam, 7);
            const angle = random() * Math.PI * 2;
            const speed = 0.35 + random() * 0.75;
            drop.userData.velocity = new Vector3(Math.cos(angle) * speed, 1.9 + random() * 1.6, Math.sin(angle) * speed);
            drop.visible = false;
            return drop;
        });
        const mist = Array.from({ length: 5 }, () => {
            const puff = mesh(g.puff, e.mist, 8);
            puff.userData.drift = new Vector3((random() - 0.5) * 0.5, 0.35 + random() * 0.35, (random() - 0.5) * 0.5);
            puff.visible = false;
            return puff;
        });
        let revealed = false;
        return {
            update: elapsed => {
                const local = elapsed - IMPACT_DELAY_MS;
                if (local < 0) {
                    rings.forEach(ring => { ring.visible = false; });
                    column.visible = false;
                    return true;
                }
                if (!revealed) {
                    revealed = true;
                    reveal();
                }
                rings.forEach((ring, k) => {
                    const t = clamp01((local - k * 160) / 950);
                    ring.visible = t > 0 && t < 1;
                    ring.position.y = OVERLAY_Y - 0.008;
                    ring.scale.setScalar(0.4 + easeOut(t) * 1.9);
                    ring.material.opacity = 0.8 * (1 - t);
                });
                const c = clamp01(local / 520);
                column.visible = c < 1;
                column.scale.set(0.7 + c * 0.7, Math.sin(Math.PI * c) * 0.8 + 0.001, 0.7 + c * 0.7);
                column.material.opacity = 0.75 * (1 - c);
                const seconds = local / 1000;
                drops.forEach(drop => {
                    const v = drop.userData.velocity;
                    const y = 0.04 + v.y * seconds - 4.9 * seconds * seconds;
                    drop.visible = y > 0;
                    drop.position.set(v.x * seconds * 0.5, y, v.z * seconds * 0.5);
                });
                mist.forEach(puff => {
                    const p = clamp01((local - 120) / 1000);
                    puff.visible = p > 0 && p < 1;
                    const d = puff.userData.drift;
                    puff.position.set(d.x * p, 0.15 + d.y * p, d.z * p);
                    puff.scale.setScalar(0.2 + easeOut(p) * 0.6);
                    puff.quaternion.copy(this.camera.quaternion);
                    puff.material.opacity = 0.45 * Math.sin(Math.PI * p);
                });
                return local < 1150;
            },
            dispose
        };
    }

    blastEffect(x, z, height, big, reveal, { immediate = false, scale = 1 } = {}) {
        const { mesh, dispose } = this.effectGroup(x, z);
        const g = this.overlayGeometries;
        const e = this.effectMaterials;
        const delay = immediate ? 0 : IMPACT_DELAY_MS;
        const flash = mesh(g.flash, e.flash, 9);
        const shock = mesh(g.foamRing, e.smoke, 6);
        const random = mulberry32(Math.floor(x * 31 + z * 71 + 2000));
        const debris = Array.from({ length: big ? 12 : 8 }, () => {
            const piece = mesh(g.debris, e.debris, 7);
            const angle = random() * Math.PI * 2;
            const speed = 0.6 + random() * 0.9;
            piece.userData.velocity = new Vector3(Math.cos(angle) * speed, 1.6 + random() * 1.4, Math.sin(angle) * speed);
            piece.userData.spin = new Vector3(random() * 9, random() * 9, random() * 9);
            piece.visible = false;
            return piece;
        });
        const puffs = Array.from({ length: big ? 7 : 5 }, (_, k) => {
            const puff = mesh(g.puff, e.fireball, 10);
            puff.userData.drift = new Vector3((random() - 0.5) * 0.5, 0.5 + random() * 0.4, (random() - 0.5) * 0.5);
            puff.userData.delay = k * 70;
            puff.visible = false;
            return puff;
        });
        const sparks = Array.from({ length: big ? 16 : 11 }, () => {
            const spark = mesh(g.streak, e.spark, 11);
            const angle = random() * Math.PI * 2;
            const speed = 1.4 + random() * 1.8;
            spark.userData.velocity = new Vector3(Math.cos(angle) * speed, 2 + random() * 2.2, Math.sin(angle) * speed);
            spark.visible = false;
            return spark;
        });
        const peak = (big ? 0.8 : 0.58) * scale;
        const hot = new Color(PALETTE.flameCore);
        const cool = new Color(PALETTE.flame);
        const soot = new Color(PALETTE.soot);
        const up = new Vector3(0, 1, 0);
        const heading = new Vector3();
        const turn = new Quaternion();
        let revealed = false;
        return {
            update: elapsed => {
                const local = elapsed - delay;
                if (local < 0) {
                    flash.visible = false;
                    shock.visible = false;
                    return true;
                }
                if (!revealed) {
                    revealed = true;
                    reveal();
                    this.flashLight(x, height + 0.45, z, (big ? 26 : 16) * scale, big ? 700 : 480);
                }
                const f = clamp01(local / 430);
                flash.visible = f < 1;
                flash.position.y = height + 0.08;
                flash.scale.setScalar(0.12 + easeOut(f) * peak);
                flash.material.opacity = (1 - f) ** 1.5;
                flash.material.color.copy(hot).lerp(cool, f);
                const s = clamp01(local / 800);
                shock.visible = s < 1;
                shock.position.y = OVERLAY_Y - 0.008;
                shock.scale.setScalar(0.5 + easeOut(s) * 2.2);
                shock.material.opacity = 0.6 * (1 - s);
                const seconds = local / 1000;
                debris.forEach(piece => {
                    const v = piece.userData.velocity;
                    const y = height + 0.05 + v.y * seconds - 4.9 * seconds * seconds;
                    piece.visible = y > 0;
                    piece.position.set(v.x * seconds * 0.6, y, v.z * seconds * 0.6);
                    piece.rotation.set(piece.userData.spin.x * seconds, piece.userData.spin.y * seconds, piece.userData.spin.z * seconds);
                });
                puffs.forEach(puff => {
                    const p = clamp01((local - puff.userData.delay) / 1300);
                    puff.visible = p > 0 && p < 1;
                    const d = puff.userData.drift;
                    puff.position.set(d.x * p, height + 0.12 + d.y * p * 1.4, d.z * p);
                    puff.scale.setScalar((0.25 + easeOut(p) * 0.75) * scale);
                    puff.quaternion.copy(this.camera.quaternion);
                    // A fireball that cools into soot.
                    puff.material.color.copy(hot).lerp(cool, clamp01(p * 3)).lerp(soot, clamp01((p - 0.25) * 1.6));
                    puff.material.opacity = 0.7 * Math.sin(Math.PI * p);
                });
                sparks.forEach(spark => {
                    const v = spark.userData.velocity;
                    const t = local / 1000;
                    const y = height + 0.06 + v.y * t - 4.9 * t * t;
                    spark.visible = y > 0 && t < 0.7;
                    if (!spark.visible) return;
                    spark.position.set(v.x * t * 0.55, y, v.z * t * 0.55);
                    heading.set(v.x * 0.55, v.y - 9.8 * t, v.z * 0.55).normalize();
                    turn.setFromUnitVectors(up, heading);
                    spark.quaternion.copy(turn);
                    spark.scale.set(1.6, 0.16 * (1 - t / 0.7) + 0.02, 1.6);
                    spark.material.opacity = 1 - t / 0.7;
                });
                return local < 1450;
            },
            dispose
        };
    }

    /** Reduced motion: a ring that fades, nothing flies. */
    pulseEffect(x, z) {
        const { mesh, dispose } = this.effectGroup(x, z);
        const ring = mesh(this.overlayGeometries.foamRing, this.effectMaterials.foam, 6);
        ring.position.y = OVERLAY_Y - 0.008;
        ring.scale.setScalar(1.8);
        return {
            update: elapsed => {
                const t = clamp01(elapsed / 400);
                ring.material.opacity = 0.7 * (1 - t);
                return t < 1;
            },
            dispose
        };
    }

    // --- Animation ------------------------------------------------------------------------------

    /** Ships ride the swell; a sunk one settles low with a list. */
    poseShip(entry, dt) {
        const rate = this.motion ? 1 - Math.exp(-dt / 0.42) : 1;
        entry.sinkValue += (entry.sinkTarget - entry.sinkValue) * rate;
        if (Math.abs(entry.sinkTarget - entry.sinkValue) < 0.002) entry.sinkValue = entry.sinkTarget;
        entry.appear += (1 - entry.appear) * (this.motion ? 1 - Math.exp(-dt / 0.18) : 1);
        if (1 - entry.appear < 0.002) entry.appear = 1;
        const amplitude = this.uniforms.wave.value;
        const t = this.time;
        const { x, z, bow } = entry.pose;
        const half = SHIP_LENGTH[entry.ship.length] * 0.4;
        const front = waveHeight(x + bow.x * half, z + bow.z * half, t) * amplitude;
        const back = waveHeight(x - bow.x * half, z - bow.z * half, t) * amplitude;
        const sink = easeInOut(entry.sinkValue);
        const pitch = Math.atan2(front - back, half * 2);
        const roll = amplitude * 1.4 * Math.sin(t * 1.25 + entry.phase);
        const body = entry.body;
        body.position.y = ((front + back) / 2) * (1 - 0.5 * sink) - 0.15 * sink + entry.lift - (1 - entry.appear) * 0.35;
        body.rotation.z = pitch * (1 - sink) + 0.075 * sink * entry.pitchSign;
        body.rotation.x = roll * (1 - sink) + 0.24 * sink * entry.rollSign;
        const surface = (front + back) / 2 + 0.012;
        const afloat = entry.look === 'solid' && entry.key !== 'preview';
        entry.wake.visible = afloat && sink < 0.5;
        entry.wake.position.y = surface;
        entry.wake.material.opacity = 0.75;
        entry.slick.visible = entry.sinkValue > 0.01;
        entry.slick.position.y = surface - 0.002;
        entry.slick.material.opacity = 0.32 * sink;
    }

    seaHeight(x, z) {
        return waveHeight(x, z, this.time) * this.uniforms.wave.value;
    }

    placeMarker(index, marker) {
        if (marker.kind === 'miss') {
            marker.mesh.position.y = this.seaHeight(marker.x, marker.z) + 0.01;
            return;
        }
        if (marker.kind === 'clear') {
            marker.mesh.position.y = OVERLAY_Y - 0.004;
            return;
        }
        const entry = this.cellShip.get(index);
        if (!entry) {
            marker.mesh.position.y = CROSS_Y.water;
            return;
        }
        const low = easeInOut(entry.sinkValue);
        marker.mesh.position.y = CROSS_Y.ship + (CROSS_Y.wreck - CROSS_Y.ship) * low + entry.body.position.y * 0.5;
    }

    stepFire(index, fire, now) {
        // A fresh hit catches fire when its shell lands, with the cross.
        const marker = this.markers.get(index);
        fire.group.visible = !marker || marker.mesh.visible;
        const entry = this.cellShip.get(index);
        const base = entry && entry.look !== 'ghost' ? SHIP_DECK[entry.ship.length] + entry.body.position.y : 0.02;
        const t = this.motion ? now / 1000 : 0.35;
        const flicker = this.motion ? Math.sin(t * 17 + fire.seed * 9) : 0;
        fire.flame.position.y = base;
        fire.core.position.y = base;
        fire.flame.scale.set(1 + 0.12 * flicker, 0.85 + 0.25 * (0.5 + 0.5 * Math.sin(t * 23 + fire.seed * 5)), 1 + 0.12 * flicker);
        fire.core.scale.set(1, 0.8 + 0.3 * (0.5 + 0.5 * Math.sin(t * 29 + fire.seed * 3)), 1);
        fire.flame.rotation.y = t * 2;
        fire.puffs.forEach((puff, k) => {
            const phase = (t * 0.42 + k / fire.puffs.length + fire.seed) % 1;
            puff.position.set(phase * 0.18, base + 0.2 + phase * 0.95, -phase * 0.1);
            puff.scale.setScalar(0.24 + phase * 0.62);
            puff.quaternion.copy(this.camera.quaternion);
            puff.material.opacity = 0.72 * Math.sin(Math.PI * phase);
        });
    }

    animate(now, dt) {
        if (this.motion) {
            this.time += dt;
            this.uniforms.time.value = this.time;
            this.textures.ripple.offset.set(this.time * 0.011, this.time * 0.006);
        }
        this.ships.forEach(entry => this.poseShip(entry, dt));
        if (this.previewShip?.root.visible) this.poseShip(this.previewShip, dt);
        this.markers.forEach((marker, index) => this.placeMarker(index, marker));
        this.fires.forEach((fire, index) => this.stepFire(index, fire, now));
        this.stepLights(now);
        this.stepBuoys();
        const reticle = this.overlays.reticle;
        if (reticle.visible) {
            reticle.position.lerp(this.aim.target, this.motion ? 1 - Math.exp(-dt / 0.05) : 1);
            if (reticle.position.distanceToSquared(this.aim.target) < 1e-6) reticle.position.copy(this.aim.target);
            this.aim.pop = Math.min(1, this.aim.pop + dt * 5);
            reticle.scale.setScalar(1 + 0.45 * (1 - easeOut(this.aim.pop)));
            if (this.motion) reticle.rotation.y += dt * 0.9;
            const glow = this.overlays.aimGlow;
            glow.position.set(reticle.position.x, OVERLAY_Y - 0.004, reticle.position.z);
            this.overlayMaterials.aimGlow.opacity = 0.16 + (this.motion ? 0.08 * Math.sin(now / 240) : 0.04);
        }
        const pending = this.overlays.pending;
        if (pending.visible) {
            const pulse = this.motion ? 0.5 + 0.5 * Math.sin(now / 150) : 1;
            pending.scale.setScalar(0.82 + pulse * 0.26);
            pending.rotation.y = this.motion ? now / 700 : 0;
            this.overlayMaterials.pending.opacity = 0.5 + pulse * 0.45;
        }
        this.effects.forEach(effect => {
            if (effect.start === null) effect.start = now;
            if (!effect.update(now - effect.start)) {
                effect.dispose();
                this.effects.delete(effect);
            }
        });
    }

    isBusy() {
        if (this.effects.size || this.cameraTween || this.state.pendingIndex !== null) return true;
        if (this.blastLights?.some(slot => slot.active)) return true;
        const reticle = this.overlays?.reticle;
        if (reticle?.visible && (this.aim.pop < 1 || reticle.position.distanceToSquared(this.aim.target) > 1e-6)) return true;
        for (const entry of this.ships.values()) {
            if (entry.sinkValue !== entry.sinkTarget || entry.appear !== 1) return true;
        }
        return false;
    }

    requestRender() {
        this.needsRender = true;
    }

    loop(now) {
        if (this.disposed || this.flat) return;
        this.frame = requestAnimationFrame(this.loop);
        if (!this.ready || !this.visible || !this.hasSize) {
            this.lastAnimateAt = null;
            return;
        }
        const busy = this.isBusy();
        if (!busy && !this.motion && !this.needsRender) return;
        // Calm water redraws at about 30 fps; shots and sinking ships at full rate.
        if (!busy && !this.needsRender && now - (this.lastRenderAt || 0) < IDLE_FRAME_MS) return;
        const dt = this.lastAnimateAt === null || this.lastAnimateAt === undefined ? 0 : Math.min(0.1, Math.max(0, (now - this.lastAnimateAt) / 1000));
        this.lastAnimateAt = now;
        if (this.cameraTween) this.stepCamera(now);
        this.animate(now, dt);
        this.renderer.render(this.scene, this.camera);
        this.needsRender = false;
        this.lastRenderAt = now;
    }

    // --- Camera ---------------------------------------------------------------------------------

    /**
     * Brings the camera as close as the frame allows and shifts the lens so the
     * board sits in the middle of the canvas (a tilted board is wider at the
     * near edge, which would otherwise leave an empty band at the top).
     */
    fitCamera() {
        // The labels and buoys, plus the open water as it fades out.
        const half = FRAME_OUTER / 2 + 0.9;
        const points = [];
        [-1, 1].forEach(sx => [-1, 1].forEach(sz => {
            points.push(new Vector3(sx * half, 0.45, sz * half));
            points.push(new Vector3(sx * half, -0.05, sz * half));
        }));
        // Masts on the far row stay in frame.
        points.push(new Vector3(-SIZE / 2, 0.7, -SIZE / 2), new Vector3(SIZE / 2, 0.7, -SIZE / 2));
        this.camera.clearViewOffset();
        const projected = new Vector3();
        const measure = distance => {
            this.placeCamera(distance);
            const box = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
            for (const point of points) {
                projected.copy(point).project(this.camera);
                if (projected.z >= 1) return null;
                box.minX = Math.min(box.minX, projected.x);
                box.maxX = Math.max(box.maxX, projected.x);
                box.minY = Math.min(box.minY, projected.y);
                box.maxY = Math.max(box.maxY, projected.y);
            }
            return box;
        };
        let low = 4;
        let high = 140;
        for (let i = 0; i < 26; i++) {
            const mid = (low + high) / 2;
            const box = measure(mid);
            const fits = box && Math.max(-box.minX, box.maxX) <= 0.97 && box.maxY - box.minY <= 1.9;
            if (fits) high = mid;
            else low = mid;
        }
        const box = measure(high);
        const center = box ? (box.maxY + box.minY) / 2 : 0;
        const width = this.viewport?.width || 1;
        const height = this.viewport?.height || 1;
        this.camera.setViewOffset(width, height, 0, -center * height / 2, width, height);
        this.camera.updateProjectionMatrix();
    }

    placeCamera(distance) {
        const { elevation, target } = this.view;
        this.camera.position.set(target.x, target.y + Math.sin(elevation) * distance, target.z + Math.cos(elevation) * distance);
        this.camera.lookAt(target);
        this.camera.updateMatrixWorld();
        this.camera.updateProjectionMatrix();
    }

    updateCamera() {
        if (!this.camera) return;
        this.fitCamera();
        this.requestRender();
    }

    resize() {
        if (this.flat || !this.renderer) return;
        const width = this.container.clientWidth;
        const height = this.container.clientHeight;
        this.hasSize = width > 0 && height > 0;
        if (!this.hasSize) return;
        this.viewport = { width, height };
        this.renderer.setSize(width, height, false);
        this.camera.aspect = width / height;
        this.camera.updateProjectionMatrix();
        this.updateCamera();
    }

    /** '3d' looks across the board; 'top' looks straight down. */
    setView(mode, { animate = true } = {}) {
        this.viewMode = mode === 'top' ? 'top' : '3d';
        if (this.flat || !this.camera) return;
        const to = VIEW_ELEVATION[this.viewMode];
        if (!animate || !this.motion) {
            this.cameraTween = null;
            this.view.elevation = to;
            this.updateCamera();
            return;
        }
        this.cameraTween = { from: this.view.elevation, to, start: null, duration: 520 };
        this.requestRender();
    }

    stepCamera(now) {
        const tween = this.cameraTween;
        if (tween.start === null) tween.start = now;
        const t = clamp01((now - tween.start) / tween.duration);
        this.view.elevation = tween.from + (tween.to - tween.from) * easeInOut(t);
        if (t >= 1) this.cameraTween = null;
        this.fitCamera();
    }

    // --- Input ----------------------------------------------------------------------------------

    bindInput() {
        const canvas = this.canvas;
        this.handlers = {
            move: event => this.onPointerMove(event),
            leave: () => this.setHover(null),
            down: event => this.onPointerDown(event),
            click: event => this.onClick(event),
            context: event => this.onContextMenu(event),
            lost: event => {
                event.preventDefault();
                console.warn('[Battleship] WebGL context lost; the board goes flat');
                this.fallBack();
            },
            // The bracket cursor is for the keyboard: focus that follows a click on
            // the canvas does not show it, Tab and the arrow keys do.
            focusIn: event => {
                this.focusVisible = !this.pointerFocus && Boolean(event.target?.matches?.(':focus-visible'));
                this.refreshOverlays();
            },
            focusOut: () => {
                // Focus moving between cells leaves and enters within one task.
                setTimeout(() => {
                    if (this.disposed) return;
                    const active = this.doc.activeElement;
                    if (active && this.grid.contains(active)) return;
                    this.focusVisible = false;
                    this.refreshOverlays();
                }, 0);
            },
            key: () => {
                const active = this.doc.activeElement;
                this.focusVisible = Boolean(active && this.grid.contains(active));
                this.refreshOverlays();
            }
        };
        canvas.addEventListener('pointermove', this.handlers.move);
        canvas.addEventListener('pointerleave', this.handlers.leave);
        canvas.addEventListener('pointerdown', this.handlers.down);
        canvas.addEventListener('click', this.handlers.click);
        canvas.addEventListener('contextmenu', this.handlers.context);
        canvas.addEventListener('webglcontextlost', this.handlers.lost);
        this.grid.addEventListener('focusin', this.handlers.focusIn);
        this.grid.addEventListener('focusout', this.handlers.focusOut);
        this.grid.addEventListener('keydown', this.handlers.key);
        if (this.motionQuery) {
            this.handlers.motion = () => {
                this.motion = !this.motionQuery.matches;
                this.uniforms.wave.value = this.motion ? WAVE_AMPLITUDE : 0;
                this.requestRender();
            };
            this.motionQuery.addEventListener?.('change', this.handlers.motion);
        }
    }

    unbindInput() {
        const canvas = this.canvas;
        if (!this.handlers) return;
        if (canvas) {
            canvas.removeEventListener('pointermove', this.handlers.move);
            canvas.removeEventListener('pointerleave', this.handlers.leave);
            canvas.removeEventListener('pointerdown', this.handlers.down);
            canvas.removeEventListener('click', this.handlers.click);
            canvas.removeEventListener('contextmenu', this.handlers.context);
            canvas.removeEventListener('webglcontextlost', this.handlers.lost);
        }
        this.grid.removeEventListener('focusin', this.handlers.focusIn);
        this.grid.removeEventListener('focusout', this.handlers.focusOut);
        this.grid.removeEventListener('keydown', this.handlers.key);
        if (this.handlers.motion) this.motionQuery?.removeEventListener?.('change', this.handlers.motion);
        this.handlers = null;
    }

    /**
     * The cell under a client point. On the own board a ship wins over the water
     * behind it, so pressing a tall bridge picks that ship.
     */
    pickCell(clientX, clientY) {
        if (this.flat || !this.canvas) return null;
        const rect = this.canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return null;
        const ndc = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
        this.camera.updateMatrixWorld();
        this.raycaster.setFromCamera(ndc, this.camera);
        if (this.side === 'own' && this.ships.size) {
            this.shipLayer.updateMatrixWorld(true);
            const meshes = [];
            this.ships.forEach(entry => { if (entry.look === 'solid') meshes.push(...entry.meshes); });
            const hit = meshes.length ? this.raycaster.intersectObjects(meshes, false)[0] : null;
            const entry = hit ? this.ships.get(hit.object.userData.shipKey) : null;
            if (entry) {
                const { ship } = entry;
                const column = ship.vertical ? ship.x : Math.min(ship.x + ship.length - 1, Math.max(ship.x, Math.floor(hit.point.x + this.size / 2)));
                const row = ship.vertical ? Math.min(ship.y + ship.length - 1, Math.max(ship.y, Math.floor(hit.point.z + this.size / 2))) : ship.y;
                return row * this.size + column;
            }
        }
        const point = new Vector3();
        if (!this.raycaster.ray.intersectPlane(this.waterPlane, point)) return null;
        return cellAtWorld(point.x, point.z, this.size);
    }

    setHover(index) {
        if (this.hoverIndex === index) return;
        this.hoverIndex = index;
        this.options.onHover?.(index);
        this.refreshOverlays();
    }

    onPointerMove(event) {
        if (this.flat) return;
        this.setHover(this.pickCell(event.clientX, event.clientY));
    }

    onPointerDown(event) {
        if (this.flat) return;
        if (this.focusVisible) {
            this.focusVisible = false;
            this.refreshOverlays();
        }
        if (!this.state.interactive) return;
        const index = this.pickCell(event.clientX, event.clientY);
        if (index !== null) this.options.onCellPointerDown?.(index, event);
    }

    onClick(event) {
        if (this.flat || !this.state.interactive) return;
        const index = this.pickCell(event.clientX, event.clientY);
        if (index === null) return;
        // The hidden grid keeps the keyboard where the pointer acted.
        this.dom.setActiveIndex(index);
        this.pointerFocus = true;
        this.dom.cells[index]?.focus({ preventScroll: true });
        this.pointerFocus = false;
        this.options.onActivate?.(index, event);
    }

    onContextMenu(event) {
        if (this.flat || !this.state.interactive || !this.options.onContextMenu) return;
        const index = this.pickCell(event.clientX, event.clientY);
        if (index === null) return;
        event.preventDefault();
        this.options.onContextMenu(index, event);
    }

    // --- BattleshipBoard interface ------------------------------------------------------------

    setActiveIndex(index) {
        this.dom.setActiveIndex(index);
        this.refreshOverlays();
    }

    focusCell(index) {
        this.dom.focusCell(index);
    }

    /** The cell under a viewport point, for drags that start outside the board. */
    cellFromPoint(clientX, clientY) {
        if (this.flat) return this.dom.cellFromPoint(clientX, clientY);
        const element = this.doc.elementFromPoint(clientX, clientY);
        if (element !== this.canvas) return null;
        return this.pickCell(clientX, clientY);
    }

    /** Client coordinates of a cell's centre on the water (tests and overlays). */
    screenPoint(index) {
        if (this.flat) return this.dom.screenPoint(index);
        const { x, z } = cellCenter(index, this.size);
        this.camera.updateMatrixWorld();
        const projected = new Vector3(x, 0, z).project(this.camera);
        const rect = this.canvas.getBoundingClientRect();
        return { x: rect.left + ((projected.x + 1) / 2) * rect.width, y: rect.top + ((1 - projected.y) / 2) * rect.height };
    }

    // --- Teardown -------------------------------------------------------------------------------

    /** Shows the inner grid as a flat board and lets WebGL go. */
    fallBack() {
        if (this.flat) return;
        this.flat = true;
        if (this.frame !== null) cancelAnimationFrame(this.frame);
        this.frame = null;
        try {
            this.disposeScene();
        } catch (error) {
            console.warn('[Battleship] 3D board cleanup failed', error);
        }
        this.container.classList.remove('is-3d', 'is-loading');
        this.container.classList.add('is-flat');
        this.options.onReady?.();
    }

    disposeScene() {
        clearTimeout(this.warmTimer);
        this.resizeObserver?.disconnect();
        this.intersection?.disconnect();
        this.unbindInput();
        this.effects.forEach(effect => effect.dispose());
        this.effects.clear();
        [...this.fires.keys()].forEach(index => this.stopFire(index));
        const geometries = new Set([...(this.disposables || []), ...Object.values(this.overlayGeometries || {})]);
        geometries.forEach(geometry => geometry.dispose());
        disposeShipModels(this.shipModels);
        const materials = new Set([
            ...Object.values(this.materials || {}),
            ...Object.values(this.overlayMaterials || {}),
            ...Object.values(this.effectMaterials || {}),
            ...Object.values(this.fireMaterials || {}),
            ...Object.values(this.decalMaterials || {}),
            ...Object.values(this.shipMaterials || {}).flatMap(look => Object.values(look))
        ]);
        materials.forEach(material => material.dispose());
        Object.values(this.textures || {}).forEach(texture => texture.dispose());
        this.environment?.dispose();
        this.renderer?.dispose();
        this.renderer?.forceContextLoss?.();
        this.canvas?.remove();
        this.loader?.remove();
        this.loader = null;
        this.renderer = null;
        this.scene = null;
        this.buoys?.forEach(buoy => buoy.glow.material.dispose());
        this.ships.forEach(entry => entry.slick.material.dispose());
        if (this.previewShip) this.previewShip.slick.material.dispose();
        this.ships.clear();
        this.markers.clear();
        this.cellShip.clear();
    }

    destroy() {
        if (this.disposed) return;
        this.disposed = true;
        if (this.frame !== null) cancelAnimationFrame(this.frame);
        if (!this.flat) {
            try {
                this.disposeScene();
            } catch (error) {
                console.warn('[Battleship] 3D board cleanup failed', error);
            }
        }
        this.dom.destroy();
        this.root.replaceChildren();
    }
}

export const BOARD_CONSTANTS = Object.freeze({ SIZE, FRAME_OUTER, SEA_SPAN, OVERLAY_Y, CROSS_Y, WAVE_AMPLITUDE, VIEW_ELEVATION });
