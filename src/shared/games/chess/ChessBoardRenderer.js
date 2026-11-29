import {
    AdditiveBlending,
    BackSide,
    BoxGeometry,
    CanvasTexture,
    CircleGeometry,
    Color,
    CylinderGeometry,
    DirectionalLight,
    ExtrudeGeometry,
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
    Raycaster,
    RepeatWrapping,
    RingGeometry,
    Scene,
    ShadowMaterial,
    Shape,
    ShapeGeometry,
    SRGBColorSpace,
    Vector2,
    Vector3,
    WebGLRenderer
} from '../../../../libs/three.games.min.js';
import { createPieceGeometries, PIECE_HEIGHTS } from './ChessPieceGeometry.js';

/**
 * WebGL chess board: a lacquered walnut frame with a brass inlay and engraved
 * coordinates, 64 parquet squares of maple and walnut whose grain turns from
 * square to square, turned boxwood and ebony pieces with brass and silver
 * fittings, legal-move markers, drag or click to move, free orbit and captured
 * pieces standing on the table beside the board.
 *
 * Moves are animated: the piece leans into its hop and settles with a small
 * squash and a ripple, a captured piece is knocked over and spun off to the
 * tray, a checked king wobbles under a pulsing red glow and a mated king falls.
 *
 * The renderer never owns the game. It draws what `setPosition()` gives it,
 * asks `selectable()` / `legalTargets()` while the player picks a move and
 * reports the choice through `onMove()`. Board and piece colours are game
 * content (docs/design-system.md, exception 3); the page around stays neutral.
 */

const FILES = 'abcdefgh';
const TILE = 0.97;
const TILE_DEPTH = 0.045;
const TILE_BEVEL = 0.01;
const TILE_TOP = TILE_DEPTH + TILE_BEVEL * 2;
const FRAME_SIZE = 9.9;
const FRAME_DEPTH = 0.32;
const FRAME_BEVEL = 0.07;
const GROUND_Y = -(FRAME_DEPTH + FRAME_BEVEL * 2) - 0.002;
const TRAY_X = 5.6;
const TRAY_STEP = 0.72;
const TRAY_SCALE = 0.8;
const LIFT = 0.07;
const DRAG_HEIGHT = 0.42;
const DRAG_THRESHOLD = 6;
const ELEVATION_MIN = 0.36;
const ELEVATION_MAX = 1.54;
const DEFAULT_ELEVATION = 0.84;
const TOP_ELEVATION = 1.36;
/** Foot radius of a king as drawn: the pivot it falls over on. */
const KING_FOOT = 0.34 * 1.2;
const KING_FALL = 1.3;

const PALETTE = Object.freeze({
    maple: { base: [200, 170, 130], early: [218, 192, 152], late: [160, 126, 88] },
    walnut: { base: [98, 63, 40], early: [124, 84, 56], late: [58, 35, 21] },
    frame: { base: [54, 33, 22], early: [76, 48, 31], late: [28, 16, 10] },
    boxwood: { base: [238, 226, 202], early: [246, 238, 220], late: [214, 192, 152] },
    ebony: { base: [36, 29, 26], early: [56, 45, 39], late: [16, 12, 10] },
    brass: '#d8ae64',
    silver: '#c4c8cf',
    label: 'rgba(226, 194, 134, 0.95)',
    labelShadow: 'rgba(10, 6, 3, 0.55)',
    markerOnLight: '#2a1a0e',
    markerOnDark: '#fff3da',
    lastMove: '#f2c45e',
    select: '#fff6e0',
    ripple: '#fff1d0',
    check: [229, 72, 77],
    hint: '#ffffff'
});

function mulberry32(seed) {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const rgba = ([r, g, b], alpha) => `rgba(${r}, ${g}, ${b}, ${alpha})`;

/**
 * Lacquered wood: wavy growth bands, fine pores along the grain and a soft
 * figure. The grain runs along the texture's u; `turn` rotates it a quarter.
 */
function woodTexture(doc, { base, early, late }, { seed, size = 1024, bands = 54, turn = false, repeat = [1, 1] }) {
    const canvas = doc.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const random = mulberry32(seed);
    ctx.fillStyle = rgba(base, 1);
    ctx.fillRect(0, 0, size, size);
    // Figure: broad light and dark clouds stretched along the grain.
    for (let i = 0; i < 40; i++) {
        const x = random() * size;
        const y = random() * size;
        const radius = 80 + random() * 260;
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(2.6, 0.5);
        const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
        const tone = random() < 0.5 ? early : late;
        gradient.addColorStop(0, rgba(tone, 0.1 + random() * 0.12));
        gradient.addColorStop(1, rgba(tone, 0));
        ctx.fillStyle = gradient;
        ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
        ctx.restore();
    }
    // Growth bands: long lines across the texture, gently waving. They wrap
    // seamlessly because every wave has a whole number of periods.
    for (let i = 0; i < bands; i++) {
        const y0 = random() * size;
        const amplitude = 4 + random() * 22;
        const periods = 1 + Math.floor(random() * 3);
        const phase = random() * Math.PI * 2;
        const dark = random() < 0.62;
        ctx.strokeStyle = rgba(dark ? late : early, 0.08 + random() * 0.2);
        ctx.lineWidth = 0.8 + random() * (dark ? 4.5 : 3);
        for (const shift of [-size, 0, size]) {
            ctx.beginPath();
            for (let x = 0; x <= size; x += 8) {
                const angle = (x / size) * Math.PI * 2 * periods + phase;
                const y = y0 + shift + Math.sin(angle) * amplitude + Math.sin(angle * 3 + phase) * amplitude * 0.22;
                if (x === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.stroke();
        }
    }
    // Pores: thousands of short dashes along the grain.
    for (let i = 0; i < 4200; i++) {
        const x = random() * size;
        const y = random() * size;
        ctx.fillStyle = rgba(late, 0.06 + random() * 0.1);
        ctx.fillRect(x, y, 3 + random() * 16, 1);
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 8;
    texture.wrapS = RepeatWrapping;
    texture.wrapT = RepeatWrapping;
    texture.repeat.set(...repeat);
    if (turn) {
        texture.center.set(0.5, 0.5);
        texture.rotation = Math.PI / 2;
    }
    return texture;
}

/** Coordinates engraved on the frame in brass, readable from the nearer side. */
function labelTexture(doc) {
    const size = 1024;
    const canvas = doc.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const unit = size / FRAME_SIZE;
    const toPixel = value => (value / FRAME_SIZE + 0.5) * size;
    ctx.font = `600 ${Math.round(unit * 0.3)}px Georgia, "Times New Roman", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const edge = 4.44;
    const draw = (text, x, z, flipped) => {
        ctx.save();
        ctx.translate(toPixel(x), toPixel(z));
        if (flipped) ctx.rotate(Math.PI);
        // A dark lower edge first: the letters read as cut into the lacquer.
        ctx.fillStyle = PALETTE.labelShadow;
        ctx.fillText(text, 0, unit * 0.018);
        ctx.fillStyle = PALETTE.label;
        ctx.fillText(text, 0, 0);
        ctx.restore();
    };
    for (let i = 0; i < 8; i++) {
        const offset = i - 3.5;
        draw(FILES[i], offset, edge, false);
        draw(FILES[i], offset, -edge, true);
        draw(String(i + 1), -edge, -offset, false);
        draw(String(i + 1), edge, -offset, true);
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 8;
    return texture;
}

/** A soft round glow in one colour: the check alarm and the selection's pool of light. */
function glowTexture(doc, color) {
    const size = 256;
    const canvas = doc.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, rgba(color, 0.95));
    gradient.addColorStop(0.45, rgba(color, 0.5));
    gradient.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}

/** The soft dark halo the board casts on the table, darker toward the frame. */
function contactTexture(doc) {
    const size = 256;
    const canvas = doc.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const inset = size * 0.18;
    // Used as an alpha map, which reads the green channel: white is opaque.
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, size, size);
    ctx.filter = `blur(${Math.round(size * 0.07)}px)`;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(inset, inset, size - inset * 2, size - inset * 2);
    const texture = new CanvasTexture(canvas);
    return texture;
}

function roundedRectShape(width, height, radius, cx = 0, cy = 0) {
    const x = cx - width / 2;
    const y = cy - height / 2;
    const shape = new Shape();
    shape.moveTo(x + radius, y);
    shape.lineTo(x + width - radius, y);
    shape.quadraticCurveTo(x + width, y, x + width, y + radius);
    shape.lineTo(x + width, y + height - radius);
    shape.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    shape.lineTo(x + radius, y + height);
    shape.quadraticCurveTo(x, y + height, x, y + height - radius);
    shape.lineTo(x, y + radius);
    shape.quadraticCurveTo(x, y, x + radius, y);
    return shape;
}

/** A square ring: outline of a square, `width` thick. */
function frameShape(outer, width, radius) {
    const shape = roundedRectShape(outer, outer, radius);
    const inner = outer - width * 2;
    const hole = roundedRectShape(inner, inner, Math.max(0.01, radius - width));
    shape.holes.push(hole);
    return shape;
}

/** Four corner brackets, the keyboard cursor. */
function bracketShapes(size, arm, width) {
    const half = size / 2;
    const shapes = [];
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy]) => {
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
        shapes.push(shape);
    });
    return shapes;
}

function flat(geometry) {
    geometry.rotateX(-Math.PI / 2);
    return geometry;
}

function overlayMaterial(color, opacity, additive = false) {
    const material = new MeshBasicMaterial({
        color: new Color(color),
        transparent: true,
        opacity,
        depthWrite: false,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2
    });
    if (additive) material.blending = AdditiveBlending;
    return material;
}

const easeInOut = t => (t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2);
const easeOut = t => 1 - (1 - t) ** 3;
const easeOutBack = t => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;

export function squareToWorld(square) {
    const file = square.charCodeAt(0) - 97;
    const rank = Number(square[1]) - 1;
    return { x: file - 3.5, z: 3.5 - rank };
}

export function worldToSquare(x, z) {
    const file = Math.floor(x + 4);
    const rank = Math.floor(4 - z);
    if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
    return FILES[file] + (rank + 1);
}

function squareShade(square) {
    return (square.charCodeAt(0) - 97 + Number(square[1]) - 1) % 2 === 0 ? 'dark' : 'light';
}

/** Studio light for reflections: a dim warm room with soft boxes and a window. */
function studioEnvironment(renderer) {
    const pmrem = new PMREMGenerator(renderer);
    const room = new Scene();
    const disposables = [];
    const roomGeometry = new BoxGeometry(24, 14, 24);
    const roomMaterial = new MeshBasicMaterial({ color: new Color(0.17, 0.15, 0.135), side: BackSide });
    disposables.push(roomGeometry, roomMaterial);
    room.add(new Mesh(roomGeometry, roomMaterial));
    const panel = (width, height, position, [r, g, b]) => {
        const geometry = new PlaneGeometry(width, height);
        const material = new MeshBasicMaterial({ color: new Color(r, g, b) });
        disposables.push(geometry, material);
        const mesh = new Mesh(geometry, material);
        mesh.position.set(...position);
        mesh.lookAt(0, 0, 0);
        room.add(mesh);
    };
    panel(10, 4, [0, 6.6, 0], [5.6, 5.3, 4.9]);
    panel(4, 6, [-10, 3, 3], [2.6, 2.4, 2.1]);
    panel(4, 6, [10, 3, -3], [1.5, 1.65, 1.9]);
    panel(8, 2.5, [0, 2.5, 11], [1.5, 1.4, 1.3]);
    panel(1.2, 7, [6, 3.5, 9], [3.2, 3.2, 3.3]);
    const target = pmrem.fromScene(room, 0.04);
    disposables.forEach(item => item.dispose());
    pmrem.dispose();
    return target;
}

export class ChessBoardRenderer {
    static isSupported(doc = globalThis.document) {
        if (typeof globalThis.WebGLRenderingContext === 'undefined') return false;
        try {
            const canvas = doc.createElement('canvas');
            return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
        } catch {
            return false;
        }
    }

    /**
     * @param {HTMLElement} host
     * @param {{
     *   orientation?: 'w' | 'b',
     *   interactive?: () => boolean,
     *   selectable?: (square: string) => boolean,
     *   legalTargets?: (square: string) => Array<{ to: string, capture?: boolean }>,
     *   onMove?: (move: { from: string, to: string }) => void,
     *   onSelect?: (square: string | null) => void,
     *   onCursor?: (square: string) => void,
     *   label?: string
     * }} options
     */
    constructor(host, options = {}) {
        this.host = host;
        this.doc = host.ownerDocument || globalThis.document;
        this.options = options;
        this.orientation = options.orientation === 'b' ? 'b' : 'w';
        this.interactive = options.interactive || (() => true);
        this.selectable = options.selectable || (() => false);
        this.legalTargets = options.legalTargets || (() => []);
        this.onMove = options.onMove || (() => {});
        this.onSelect = options.onSelect || (() => {});
        this.onCursor = options.onCursor || (() => {});
        this.disposed = false;
        this.needsRender = true;
        this.frame = null;
        this.tweens = new Set();
        this.effects = new Set();
        this.pointer = null;
        this.selected = null;
        this.targets = [];
        this.hovered = null;
        this.cursor = null;
        this.cursorVisible = false;
        this.pieces = new Map();
        this.trays = { w: [], b: [] };
        this.lastMove = null;
        this.checkSquare = null;
        this.mateSquare = null;
        this.hint = null;
        this.reducedMotion = Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
        this.camera = new PerspectiveCamera(30, 1, 0.1, 200);
        this.view = {
            azimuth: this.orientation === 'w' ? 0 : Math.PI,
            elevation: DEFAULT_ELEVATION,
            zoom: 1,
            target: new Vector3(0, 0.2, 0)
        };

        this.renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
        this.renderer.outputColorSpace = SRGBColorSpace;
        this.renderer.toneMapping = NeutralToneMapping;
        this.renderer.toneMappingExposure = 1.05;
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = PCFShadowMap;
        // Shadows are redrawn only when something casting them moved (requestRender()).
        this.renderer.shadowMap.autoUpdate = false;
        this.shadowsDirty = true;
        this.renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
        this.canvas = this.renderer.domElement;
        this.canvas.className = 'chess-canvas';
        this.canvas.tabIndex = 0;
        this.canvas.setAttribute('role', 'application');
        if (options.label) this.canvas.setAttribute('aria-label', options.label);
        host.appendChild(this.canvas);

        this.scene = new Scene();
        this.environment = studioEnvironment(this.renderer);
        this.scene.environment = this.environment.texture;
        this.scene.environmentIntensity = 0.7;

        this.buildLights();
        this.buildMaterials();
        this.buildBoard();
        this.buildOverlays();

        this.raycaster = new Raycaster();
        this.dragPlane = new Plane(new Vector3(0, 1, 0), -DRAG_HEIGHT);
        this.bindInput();
        this.resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.resize()) : null;
        this.resizeObserver?.observe(host);
        this.resize();
        this.warmUp();
        this.loop = this.loop.bind(this);
        this.frame = requestAnimationFrame(this.loop);
    }

    /**
     * Compiles every material before the first frame, without blocking where the
     * browser compiles in parallel, so the page does not freeze on the first
     * render or the first selection. Rendering waits for it (at most 5 s).
     */
    warmUp() {
        this.ready = false;
        const extras = ['w', 'b', 'wSelected', 'bSelected'].map(key => {
            const mesh = new Mesh(this.pieceGeometries.q, this.pieceMaterials[key]);
            mesh.visible = false;
            this.scene.add(mesh);
            return mesh;
        });
        let timer = null;
        const finish = () => {
            if (this.ready || this.disposed) return;
            clearTimeout(timer);
            this.ready = true;
            extras.forEach(mesh => this.scene.remove(mesh));
            this.requestRender();
            this.options.onReady?.();
        };
        timer = setTimeout(finish, 5000);
        try {
            const compiling = this.renderer.compileAsync?.(this.scene, this.camera);
            if (compiling) compiling.then(finish, finish);
            else finish();
        } catch (error) {
            console.warn('[ChessBoard] shader warm-up failed', error);
            finish();
        }
    }

    // --- Scene ------------------------------------------------------------------------------

    buildLights() {
        this.scene.add(new HemisphereLight('#fff4e6', '#2e2620', 0.36));
        const key = new DirectionalLight('#fff1de', 2.6);
        key.position.set(-6, 10, 5);
        key.castShadow = true;
        key.shadow.mapSize.set(2048, 2048);
        key.shadow.camera.left = -8;
        key.shadow.camera.right = 8;
        key.shadow.camera.top = 8;
        key.shadow.camera.bottom = -8;
        key.shadow.camera.near = 2;
        key.shadow.camera.far = 30;
        key.shadow.radius = 5;
        key.shadow.bias = -0.0004;
        key.shadow.normalBias = 0.018;
        this.scene.add(key);
        const fill = new DirectionalLight('#dfe7f7', 0.45);
        fill.position.set(7, 5, -6);
        this.scene.add(fill);
        // A cool rim from behind the far side outlines the pieces' crowns.
        const rim = new DirectionalLight('#cfdcff', 0.75);
        rim.position.set(2, 4, -10);
        this.scene.add(rim);
    }

    buildMaterials() {
        this.textures = {
            maple: woodTexture(this.doc, PALETTE.maple, { seed: 11 }),
            walnut: woodTexture(this.doc, PALETTE.walnut, { seed: 29 }),
            frame: woodTexture(this.doc, PALETTE.frame, { seed: 47, bands: 70 }),
            boxwood: woodTexture(this.doc, PALETTE.boxwood, { seed: 5, size: 512, bands: 30, turn: true, repeat: [2, 1] }),
            ebony: woodTexture(this.doc, PALETTE.ebony, { seed: 71, size: 512, bands: 36, turn: true, repeat: [2, 1] }),
            labels: labelTexture(this.doc),
            glow: glowTexture(this.doc, PALETTE.check),
            light: glowTexture(this.doc, [255, 236, 196]),
            contact: contactTexture(this.doc)
        };
        // Squares map board coordinates (-4…4) onto one texture span; each
        // square then shifts and turns its own patch of wood.
        [this.textures.maple, this.textures.walnut, this.textures.frame].forEach(texture => {
            texture.repeat.set(1 / 8, 1 / 8);
            texture.offset.set(0.5, 0.5);
        });
        const t = this.textures;
        this.materials = {
            light: new MeshPhysicalMaterial({ map: t.maple, roughness: 0.42, clearcoat: 0.85, clearcoatRoughness: 0.14 }),
            dark: new MeshPhysicalMaterial({ map: t.walnut, roughness: 0.46, clearcoat: 0.85, clearcoatRoughness: 0.14 }),
            frame: new MeshPhysicalMaterial({ map: t.frame, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.08 }),
            trim: new MeshStandardMaterial({ color: new Color(PALETTE.brass), roughness: 0.26, metalness: 1 }),
            labels: new MeshBasicMaterial({ map: t.labels, transparent: true, depthWrite: false, toneMapped: false }),
            ground: new ShadowMaterial({ opacity: 0.32 }),
            contact: new MeshBasicMaterial({ color: new Color('#000000'), alphaMap: t.contact, transparent: true, opacity: 0.55, depthWrite: false })
        };
        const wood = (map, options) => new MeshPhysicalMaterial({ map, clearcoat: 1, ...options });
        const metal = color => new MeshStandardMaterial({ color: new Color(color), roughness: 0.28, metalness: 1, envMapIntensity: 1.5 });
        const woodW = wood(t.boxwood, { roughness: 0.38, clearcoatRoughness: 0.12 });
        const woodB = wood(t.ebony, { roughness: 0.3, clearcoatRoughness: 0.06 });
        const brass = metal(PALETTE.brass);
        const silver = metal(PALETTE.silver);
        // A lifted piece glows faintly so the selection reads at any angle.
        const woodWSelected = woodW.clone();
        woodWSelected.emissive = new Color('#ffcf8a');
        woodWSelected.emissiveIntensity = 0.16;
        const woodBSelected = woodB.clone();
        woodBSelected.emissive = new Color('#e0c49a');
        woodBSelected.emissiveIntensity = 0.2;
        // Material slots follow the geometry groups: 0 wood, 1 metal.
        this.pieceMaterials = {
            w: [woodW, brass],
            b: [woodB, silver],
            wSelected: [woodWSelected, brass],
            bSelected: [woodBSelected, silver]
        };
        this.pieceGeometries = createPieceGeometries();
        this.pickGeometry = new CylinderGeometry(0.4, 0.42, 0.78, 14);
        this.pickGeometry.translate(0, 0.39, 0);
        this.pickMaterial = new MeshBasicMaterial({ visible: false });
    }

    buildBoard() {
        this.board = new Group();
        this.scene.add(this.board);
        this.disposables = [];

        const frameGeometry = flat(new ExtrudeGeometry(roundedRectShape(FRAME_SIZE - FRAME_BEVEL * 2, FRAME_SIZE - FRAME_BEVEL * 2, 0.32), {
            depth: FRAME_DEPTH,
            bevelEnabled: true,
            bevelThickness: FRAME_BEVEL,
            bevelSize: FRAME_BEVEL,
            bevelSegments: 5,
            curveSegments: 10
        }));
        frameGeometry.translate(0, -FRAME_DEPTH - FRAME_BEVEL, 0);
        const frame = new Mesh(frameGeometry, this.materials.frame);
        frame.castShadow = true;
        frame.receiveShadow = true;
        this.board.add(frame);
        this.disposables.push(frameGeometry);

        // Brass inlay around the squares, and a thinner one near the edge.
        [[8.22, 0.07, 0.06], [9.5, 0.035, 0.26]].forEach(([outer, width, radius]) => {
            const geometry = flat(new ExtrudeGeometry(frameShape(outer, width, radius), {
                depth: 0.012,
                bevelEnabled: true,
                bevelThickness: 0.006,
                bevelSize: 0.006,
                bevelSegments: 2,
                curveSegments: 8
            }));
            geometry.translate(0, -0.012, 0);
            const trim = new Mesh(geometry, this.materials.trim);
            trim.receiveShadow = true;
            this.board.add(trim);
            this.disposables.push(geometry);
        });

        const labelGeometry = flat(new PlaneGeometry(FRAME_SIZE, FRAME_SIZE));
        const labels = new Mesh(labelGeometry, this.materials.labels);
        labels.position.y = 0.002;
        labels.renderOrder = 1;
        this.board.add(labels);
        this.disposables.push(labelGeometry);

        this.tiles = [];
        const random = mulberry32(97);
        for (let rank = 0; rank < 8; rank++) {
            for (let file = 0; file < 8; file++) {
                const square = FILES[file] + (rank + 1);
                const { x, z } = squareToWorld(square);
                // The cap's UVs are the shape's own coordinates: board space.
                const geometry = flat(new ExtrudeGeometry(roundedRectShape(TILE - TILE_BEVEL * 2, TILE - TILE_BEVEL * 2, 0.03, x, -z), {
                    depth: TILE_DEPTH,
                    bevelEnabled: true,
                    bevelThickness: TILE_BEVEL,
                    bevelSize: TILE_BEVEL,
                    bevelSegments: 2,
                    curveSegments: 3
                }));
                geometry.translate(0, TILE_BEVEL, 0);
                this.parquetUvs(geometry, x, -z, (file + rank) % 2 === 1, random);
                const tile = new Mesh(geometry, squareShade(square) === 'dark' ? this.materials.dark : this.materials.light);
                tile.receiveShadow = true;
                tile.userData.square = square;
                this.board.add(tile);
                this.tiles.push(tile);
                this.disposables.push(geometry);
            }
        }

        const groundGeometry = flat(new PlaneGeometry(60, 60));
        const ground = new Mesh(groundGeometry, this.materials.ground);
        ground.position.y = GROUND_Y;
        ground.receiveShadow = true;
        this.scene.add(ground);
        this.disposables.push(groundGeometry);

        const contactGeometry = flat(new PlaneGeometry(FRAME_SIZE * 1.5, FRAME_SIZE * 1.5));
        const contact = new Mesh(contactGeometry, this.materials.contact);
        contact.position.y = GROUND_Y + 0.001;
        contact.renderOrder = -1;
        this.scene.add(contact);
        this.disposables.push(contactGeometry);
    }

    /**
     * Gives a square its own patch of wood: a random shift, and on alternate
     * squares the grain turned a quarter, like a parquet.
     */
    parquetUvs(geometry, cx, cy, turned, random) {
        const uv = geometry.attributes.uv;
        const shiftU = Math.floor(random() * 8) - 4 + random() * 0.4;
        const shiftV = Math.floor(random() * 8) - 4 + random() * 0.4;
        for (let i = 0; i < uv.count; i++) {
            let u = uv.getX(i) - cx;
            let v = uv.getY(i) - cy;
            if (turned) [u, v] = [v, -u];
            uv.setXY(i, cx + u + shiftU, cy + v + shiftV);
        }
    }

    buildOverlays() {
        const lift = TILE_TOP + 0.004;
        this.overlayGeometries = {
            fill: flat(new PlaneGeometry(TILE - 0.02, TILE - 0.02)),
            frame: flat(new ShapeGeometry(frameShape(TILE - 0.03, 0.065, 0.05), 4)),
            thinFrame: flat(new ShapeGeometry(frameShape(TILE - 0.03, 0.035, 0.05), 4)),
            brackets: flat(new ShapeGeometry(bracketShapes(TILE - 0.08, 0.24, 0.06))),
            dot: flat(new CircleGeometry(0.13, 40)),
            ring: flat(new RingGeometry(0.39, 0.45, 56)),
            ripple: flat(new RingGeometry(0.4, 0.46, 56)),
            glow: flat(new PlaneGeometry(1.6, 1.6)),
            pool: flat(new PlaneGeometry(1.5, 1.5))
        };
        this.overlayMaterials = {
            lastMove: overlayMaterial(PALETTE.lastMove, 0.3),
            select: overlayMaterial(PALETTE.select, 0.95),
            hover: overlayMaterial(PALETTE.select, 0.55),
            cursor: overlayMaterial(PALETTE.select, 0.95),
            hint: overlayMaterial(PALETTE.hint, 0.85),
            markerOnLight: overlayMaterial(PALETTE.markerOnLight, 0.36),
            markerOnDark: overlayMaterial(PALETTE.markerOnDark, 0.48),
            glow: new MeshBasicMaterial({ map: this.textures.glow, transparent: true, depthWrite: false, toneMapped: false }),
            pool: new MeshBasicMaterial({ map: this.textures.light, transparent: true, opacity: 0.4, depthWrite: false, toneMapped: false, blending: AdditiveBlending })
        };
        const make = (geometry, material, order = 2) => {
            const mesh = new Mesh(geometry, material);
            mesh.position.y = lift;
            mesh.renderOrder = order;
            mesh.visible = false;
            this.board.add(mesh);
            return mesh;
        };
        const g = this.overlayGeometries;
        const m = this.overlayMaterials;
        this.overlays = {
            lastFrom: make(g.fill, m.lastMove),
            lastTo: make(g.fill, m.lastMove),
            check: make(g.glow, m.glow, 3),
            pool: make(g.pool, m.pool, 3),
            select: make(g.frame, m.select, 4),
            hover: make(g.thinFrame, m.hover, 4),
            cursor: make(g.brackets, m.cursor, 5),
            hintFrom: make(g.thinFrame, m.hint, 4),
            hintTo: make(g.frame, m.hint, 4)
        };
        this.markers = [];
        this.hintArrow = null;
    }

    placeOverlay(mesh, square) {
        if (!square) {
            mesh.visible = false;
            return;
        }
        const { x, z } = squareToWorld(square);
        mesh.position.x = x;
        mesh.position.z = z;
        mesh.visible = true;
    }

    // --- Pieces ---------------------------------------------------------------------------

    createPiece(type, color) {
        const mesh = new Mesh(this.pieceGeometries[type], this.pieceMaterials[color]);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        // Facing first, then leaning about world axes (see lean()).
        mesh.rotation.order = 'ZXY';
        // Knights show their profile, facing left from their owner's side.
        const baseY = type === 'n' ? (color === 'w' ? Math.PI : 0) : 0;
        mesh.userData = { type, color, square: null, baseY };
        mesh.rotation.y = baseY;
        mesh.visible = true;
        // Clicks hit a low invisible drum around the foot, not the whole piece:
        // the crown of a king in front must not cover the pawn behind it.
        const picker = new Mesh(this.pickGeometry, this.pickMaterial);
        picker.userData.piece = mesh;
        mesh.add(picker);
        mesh.userData.picker = picker;
        this.scene.add(mesh);
        return mesh;
    }

    removePiece(mesh) {
        this.tweens.forEach(tween => { if (tween.mesh === mesh) this.tweens.delete(tween); });
        this.scene.remove(mesh);
    }

    /** Tilts a piece by `angle` toward the world direction (dx, dz), keeping its facing. */
    lean(mesh, dx, dz, angle) {
        mesh.rotation.x = angle * dz;
        mesh.rotation.z = -angle * dx;
        mesh.rotation.y = mesh.userData.baseY;
    }

    restPosition(square) {
        const { x, z } = squareToWorld(square);
        return new Vector3(x, TILE_TOP, z);
    }

    trayPosition(capturer, index) {
        const column = Math.floor(index / 8);
        const row = index % 8;
        const side = capturer === 'w' ? 1 : -1;
        return new Vector3(side * (TRAY_X + column * 0.66), GROUND_Y, side * (3.3 - row * TRAY_STEP));
    }

    /**
     * Which way a king of this colour falls: back toward its own edge and to one
     * side, so it clears its neighbours and still shows its length to both players.
     */
    fallDirection(color) {
        return color === 'w' ? { x: -0.6, z: 0.8 } : { x: 0.6, z: -0.8 };
    }

    /** Lays a king `angle` over, pivoting on the rim of its foot. */
    poseFallen(mesh, square, angle) {
        const rest = this.restPosition(square);
        const { x, z } = this.fallDirection(mesh.userData.color);
        const along = KING_FOOT * (1 - Math.cos(angle));
        mesh.position.set(rest.x + x * along, rest.y + KING_FOOT * Math.sin(angle) * 0.92, rest.z + z * along);
        this.lean(mesh, x, z, angle);
    }

    /**
     * Shows a position without animation.
     * @param {Array<{ square: string, type: string, color: string }>} pieces
     * @param {{ lastMove?: { from: string, to: string } | null, check?: string | null,
     *   mate?: string | null, captured?: { w: string[], b: string[] } }} [extras]
     *   captured.w lists what white took; mate is the square of a mated king
     */
    setPosition(pieces, { lastMove = null, check = null, mate = null, captured = null } = {}) {
        this.finishTweens();
        const wanted = new Map(pieces.map(piece => [piece.square, piece]));
        const free = [];
        this.pieces.forEach((mesh, square) => {
            const piece = wanted.get(square);
            if (piece && piece.type === mesh.userData.type && piece.color === mesh.userData.color) return;
            this.pieces.delete(square);
            free.push(mesh);
        });
        wanted.forEach((piece, square) => {
            if (this.pieces.has(square)) return;
            const index = free.findIndex(mesh => mesh.userData.type === piece.type && mesh.userData.color === piece.color);
            const mesh = index >= 0 ? free.splice(index, 1)[0] : this.createPiece(piece.type, piece.color);
            this.pieces.set(square, mesh);
        });
        free.forEach(mesh => this.removePiece(mesh));
        this.mateSquare = mate && this.pieces.get(mate)?.userData.type === 'k' ? mate : null;
        this.pieces.forEach((mesh, square) => {
            mesh.userData.square = square;
            mesh.scale.setScalar(1);
            mesh.material = this.pieceMaterials[mesh.userData.color];
            if (square === this.mateSquare) {
                this.poseFallen(mesh, square, KING_FALL);
            } else {
                mesh.position.copy(this.restPosition(square));
                this.lean(mesh, 0, 0, 0);
            }
        });
        if (captured) this.setTrays(captured);
        this.lastMove = lastMove;
        this.checkSquare = check;
        if (this.selected && !this.pieces.has(this.selected)) this.selected = null;
        this.refreshOverlays();
        this.requestRender();
    }

    setTrays(captured) {
        ['w', 'b'].forEach(capturer => {
            const victimColor = capturer === 'w' ? 'b' : 'w';
            const types = captured[capturer] || [];
            const tray = this.trays[capturer];
            while (tray.length > types.length) this.removePiece(tray.pop());
            types.forEach((type, index) => {
                let mesh = tray[index];
                if (!mesh || mesh.userData.type !== type) {
                    if (mesh) this.removePiece(mesh);
                    mesh = this.createPiece(type, victimColor);
                    tray[index] = mesh;
                }
                mesh.position.copy(this.trayPosition(capturer, index));
                mesh.scale.setScalar(TRAY_SCALE);
                this.lean(mesh, 0, 0, 0);
                mesh.visible = this.traysInFrame !== false;
            });
        });
    }

    /**
     * Animates a move made by either side. `move` is a ChessGame move
     * (from, to, color, captureSquare, rookFrom/rookTo, promotion, check, mate).
     * Resolves when everything has landed (and a mated king has fallen); the
     * caller then confirms with setPosition().
     */
    animateMove(move) {
        return new Promise(resolve => {
            if (this.disposed) { resolve(); return; }
            this.clearSelection();
            const mesh = this.pieces.get(move.from);
            if (!mesh) { resolve(); return; }
            const jobs = [];
            const target = this.restPosition(move.to);
            const travel = new Vector3().subVectors(target, mesh.position).setY(0);
            const distance = travel.length();
            const heading = distance > 0.01 ? travel.clone().normalize() : new Vector3(0, 0, 1);
            const flight = 230 + Math.min(260, distance * 55);
            const victim = move.captureSquare ? this.pieces.get(move.captureSquare) : null;
            if (victim && victim !== mesh) {
                this.pieces.delete(move.captureSquare);
                const capturer = move.color;
                const tray = this.trays[capturer];
                tray.push(victim);
                const slot = this.trayPosition(capturer, tray.length - 1);
                // Knocked back the way the attacker came, then spun off to the tray.
                const knockAt = Math.max(0, flight - 120);
                this.addEffect(this.knockEffect(victim, heading, knockAt));
                const job = this.tweenPiece(victim, slot, {
                    delay: knockAt + 150,
                    duration: 560,
                    arc: 1.4,
                    scale: this.traysInFrame ? TRAY_SCALE : 0.01,
                    lean: { dx: heading.x, dz: heading.z, from: 0.5, to: 0 },
                    spin: (heading.x >= 0 ? 1 : -1) * Math.PI * 2
                });
                jobs.push(job.then(() => {
                    victim.visible = this.traysInFrame !== false;
                    victim.scale.setScalar(TRAY_SCALE);
                    this.lean(victim, 0, 0, 0);
                }));
            }
            this.pieces.delete(move.from);
            this.pieces.set(move.to, mesh);
            mesh.userData.square = move.to;
            const arc = move.piece === 'n' ? 0.75 : 0.18 + Math.min(0.3, distance * 0.04);
            jobs.push(this.tweenPiece(mesh, target, {
                duration: flight,
                arc,
                lean: { dx: heading.x, dz: heading.z, from: 0, to: 0, swing: move.piece === 'n' ? 0.22 : 0.14 }
            }).then(() => this.land(mesh, move.to, Boolean(victim))));
            if (move.rookFrom && move.rookTo) {
                const rook = this.pieces.get(move.rookFrom);
                if (rook) {
                    this.pieces.delete(move.rookFrom);
                    this.pieces.set(move.rookTo, rook);
                    rook.userData.square = move.rookTo;
                    const rookTo = this.restPosition(move.rookTo);
                    const rookDir = new Vector3().subVectors(rookTo, rook.position).setY(0).normalize();
                    jobs.push(this.tweenPiece(rook, rookTo, {
                        delay: 90,
                        duration: 360,
                        arc: 0.55,
                        lean: { dx: rookDir.x, dz: rookDir.z, from: 0, to: 0, swing: 0.14 }
                    }).then(() => this.land(rook, move.rookTo, false)));
                }
            }
            Promise.all(jobs).then(() => {
                if (this.disposed) { resolve(); return; }
                let finished = Promise.resolve();
                if (move.promotion) {
                    this.removePiece(mesh);
                    const promoted = this.createPiece(move.promotion, move.color);
                    promoted.position.copy(target);
                    promoted.userData.square = move.to;
                    promoted.scale.setScalar(0.2);
                    this.pieces.set(move.to, promoted);
                    this.ripple(move.to, 1.4);
                    finished = this.tweenPiece(promoted, target, { duration: 300, arc: 0, scale: 1 });
                }
                finished.then(() => {
                    const king = [...this.pieces.entries()].find(([, piece]) => piece.userData.type === 'k' && piece.userData.color !== move.color);
                    if (!king || this.disposed) { resolve(); return; }
                    if (move.mate) {
                        this.topple(king[1], king[0]).then(resolve);
                        return;
                    }
                    if (move.check) this.addEffect(this.wobbleEffect(king[1]));
                    resolve();
                });
            });
        });
    }

    /** Moves a mesh along a hop to `target`; also eases its scale, lean and spin. */
    tweenPiece(mesh, target, { delay = 0, duration = 300, arc = 0.2, scale = null, lean = null, spin = 0 } = {}) {
        return new Promise(resolve => {
            const tween = {
                mesh,
                from: mesh.position.clone(),
                to: target.clone(),
                fromScale: mesh.scale.x,
                toScale: scale ?? mesh.scale.x,
                arc,
                lean,
                spin: this.reducedMotion ? 0 : spin,
                delay,
                duration: Math.max(1, duration),
                start: null,
                resolve,
                timer: null
            };
            // Hidden tabs stop animation frames; a timer lands the piece anyway.
            tween.timer = setTimeout(() => this.finishTween(tween), delay + duration + 200);
            this.tweens.add(tween);
            this.requestRender();
        });
    }

    stepTweens(time) {
        this.tweens.forEach(tween => {
            if (tween.start === null) tween.start = time + tween.delay;
            const elapsed = time - tween.start;
            if (elapsed < 0) return;
            const t = Math.min(1, elapsed / tween.duration);
            const eased = easeInOut(t);
            const mesh = tween.mesh;
            mesh.position.lerpVectors(tween.from, tween.to, eased);
            mesh.position.y += Math.sin(Math.PI * eased) * tween.arc;
            mesh.scale.setScalar(tween.fromScale + (tween.toScale - tween.fromScale) * easeOut(t));
            if (tween.lean && !this.reducedMotion) {
                const { dx, dz, from, to, swing = 0 } = tween.lean;
                // Leans into the hop, levels out at the top and lands upright.
                const angle = from + (to - from) * easeOut(t) + swing * Math.sin(Math.PI * 2 * eased) * (1 - eased);
                this.lean(mesh, dx, dz, angle);
            }
            if (tween.spin) mesh.rotation.y = mesh.userData.baseY + tween.spin * easeOut(t);
            if (t >= 1) this.finishTween(tween);
        });
        this.requestRender();
    }

    finishTween(tween) {
        if (!this.tweens.has(tween)) return;
        clearTimeout(tween.timer);
        this.tweens.delete(tween);
        tween.mesh.position.copy(tween.to);
        tween.mesh.scale.setScalar(tween.toScale);
        if (tween.lean || tween.spin) this.lean(tween.mesh, 0, 0, tween.lean?.to ?? 0);
        this.requestRender();
        tween.resolve();
    }

    finishTweens() {
        Array.from(this.tweens).forEach(tween => this.finishTween(tween));
    }

    isAnimating() {
        return this.tweens.size > 0;
    }

    // --- Effects ------------------------------------------------------------------------------
    //
    // An effect is a function of the frame time that returns true while it still
    // runs. Effects are only cosmetic: setPosition() may overwrite what they
    // drew, and each one checks that its piece is still where it started.

    addEffect(effect) {
        if (!effect) return;
        this.effects.add(effect);
        this.requestRender();
    }

    stepEffects(time) {
        this.effects.forEach(effect => {
            if (!effect(time)) this.effects.delete(effect);
        });
        if (this.effects.size) this.requestRender();
    }

    /** The touch-down: a short squash and stretch and a ring on the square. */
    land(mesh, square, capture) {
        this.ripple(square, capture ? 1.25 : 1);
        if (this.reducedMotion) return;
        let start = null;
        this.addEffect(time => {
            if (start === null) start = time;
            const elapsed = (time - start) / 1000;
            if (!(elapsed < 0.32) || this.pieces.get(square) !== mesh) {
                if (this.pieces.get(square) === mesh) mesh.scale.setScalar(1);
                return false;
            }
            const wave = Math.exp(-elapsed / 0.07) * Math.cos(elapsed * Math.PI * 2 * 5);
            mesh.scale.set(1 + wave * 0.045, 1 - wave * 0.07, 1 + wave * 0.045);
            return true;
        });
    }

    /** An expanding, fading ring on a square. */
    ripple(square, strength = 1) {
        if (this.reducedMotion) return;
        const material = overlayMaterial(PALETTE.ripple, 0.55 * strength, true);
        const ring = new Mesh(this.overlayGeometries.ripple, material);
        const { x, z } = squareToWorld(square);
        ring.position.set(x, TILE_TOP + 0.006, z);
        ring.renderOrder = 4;
        this.board.add(ring);
        let start = null;
        this.addEffect(time => {
            if (start === null) start = time;
            const t = Math.min(1, (time - start) / 420);
            ring.scale.setScalar(0.55 + easeOut(t) * 0.75 * strength);
            material.opacity = 0.55 * strength * (1 - t);
            if (t < 1) return true;
            this.board.remove(ring);
            material.dispose();
            return false;
        });
    }

    /** A captured piece rocks back as the attacker arrives. */
    knockEffect(mesh, heading, delay) {
        if (this.reducedMotion) return null;
        let start = null;
        return time => {
            if (start === null) start = time + delay;
            const t = (time - start) / 150;
            if (t < 0) return true;
            if (!(t < 1) || this.isTweening(mesh)) return false;
            this.lean(mesh, heading.x, heading.z, 0.5 * easeOut(t));
            mesh.position.y = TILE_TOP + Math.sin(Math.PI * t) * 0.06;
            return true;
        };
    }

    /** A king in check shudders once. */
    wobbleEffect(mesh) {
        if (this.reducedMotion) return null;
        let start = null;
        return time => {
            if (start === null) start = time;
            const elapsed = (time - start) / 1000;
            if (!(elapsed < 0.6) || this.isTweening(mesh)) {
                this.lean(mesh, 0, 0, 0);
                return false;
            }
            const amount = Math.exp(-elapsed / 0.16) * Math.sin(elapsed * Math.PI * 2 * 7) * 0.09;
            this.lean(mesh, 1, 0.3, amount);
            return true;
        };
    }

    /** A mated king falls over and settles; resolves once it lies still. */
    topple(mesh, square) {
        this.mateSquare = square;
        if (this.reducedMotion) {
            this.poseFallen(mesh, square, KING_FALL);
            this.requestRender();
            return Promise.resolve();
        }
        return new Promise(resolve => {
            let start = null;
            let landed = false;
            const done = () => {
                if (landed) return;
                landed = true;
                this.poseFallen(mesh, square, KING_FALL);
                this.ripple(square, 1.5);
                resolve();
            };
            // Hidden tabs stop animation frames; a timer lays the king down anyway.
            const timer = setTimeout(() => {
                this.effects.delete(effect);
                done();
            }, 1400);
            const effect = time => {
                if (start === null) start = time + 120;
                const elapsed = (time - start) / 1000;
                if (elapsed < 0) return true;
                const fall = 0.5;
                if (!(elapsed < fall + 0.35)) {
                    clearTimeout(timer);
                    done();
                    return false;
                }
                let angle;
                if (elapsed < fall) {
                    // Slow to start, like a real piece tipping past its balance point.
                    angle = KING_FALL * (elapsed / fall) ** 2.4;
                } else {
                    const after = elapsed - fall;
                    angle = KING_FALL - Math.abs(Math.sin(after * Math.PI * 2 * 3)) * Math.exp(-after / 0.08) * 0.16;
                }
                this.poseFallen(mesh, square, angle);
                return true;
            };
            this.addEffect(effect);
        });
    }

    /** Legal-move markers grow in, nearest first. */
    popMarkers() {
        if (this.reducedMotion || !this.selected) return;
        const origin = squareToWorld(this.selected);
        let start = null;
        const markers = this.markers.filter(mesh => mesh.visible);
        markers.forEach(mesh => mesh.scale.setScalar(0.001));
        this.addEffect(time => {
            if (start === null) start = time;
            let running = false;
            markers.forEach(mesh => {
                const delay = Math.hypot(mesh.position.x - origin.x, mesh.position.z - origin.z) * 22;
                const t = Math.min(1, Math.max(0, (time - start - delay) / 190));
                mesh.scale.setScalar(Math.max(0.001, easeOutBack(t)));
                if (t < 1) running = true;
            });
            return running;
        });
    }

    // --- Selection and markers --------------------------------------------------------------

    select(square) {
        if (this.selected === square) return;
        this.selected = square;
        this.targets = square ? this.legalTargets(square) : [];
        this.refreshOverlays();
        this.popMarkers();
        this.onSelect(square);
    }

    clearSelection() {
        if (!this.selected && !this.targets.length) return;
        this.selected = null;
        this.targets = [];
        this.hovered = null;
        this.refreshOverlays();
        this.onSelect(null);
    }

    isTarget(square) {
        return this.targets.some(target => target.to === square);
    }

    refreshOverlays() {
        const o = this.overlays;
        this.placeOverlay(o.lastFrom, this.lastMove?.from || null);
        this.placeOverlay(o.lastTo, this.lastMove?.to || null);
        this.placeOverlay(o.check, this.checkSquare);
        this.placeOverlay(o.select, this.selected);
        this.placeOverlay(o.pool, this.selected);
        this.placeOverlay(o.hover, this.hovered && this.hovered !== this.selected && this.isTarget(this.hovered) ? this.hovered : null);
        this.placeOverlay(o.cursor, this.cursorVisible ? this.cursor : null);
        this.placeOverlay(o.hintFrom, this.hint?.from || null);
        this.placeOverlay(o.hintTo, this.hint?.to || null);
        this.updateHintArrow();

        while (this.markers.length < this.targets.length) {
            const mesh = new Mesh(this.overlayGeometries.dot, this.overlayMaterials.markerOnLight);
            mesh.renderOrder = 3;
            mesh.position.y = TILE_TOP + 0.005;
            this.board.add(mesh);
            this.markers.push(mesh);
        }
        this.markers.forEach((mesh, index) => {
            const target = this.targets[index];
            if (!target) {
                mesh.visible = false;
                return;
            }
            const occupied = this.pieces.has(target.to) || target.capture;
            mesh.geometry = occupied ? this.overlayGeometries.ring : this.overlayGeometries.dot;
            mesh.material = squareShade(target.to) === 'dark' ? this.overlayMaterials.markerOnDark : this.overlayMaterials.markerOnLight;
            this.placeOverlay(mesh, target.to);
        });

        this.pieces.forEach((mesh, square) => {
            const lifted = square === this.selected && this.pointer?.mode !== 'drag';
            mesh.material = this.pieceMaterials[lifted ? `${mesh.userData.color}Selected` : mesh.userData.color];
            if (square === this.mateSquare) return;
            // Only a piece resting on its own square is lifted or lowered here; a
            // dropped piece keeps its height until its move animation takes it.
            const rest = this.restPosition(square);
            const onSquare = Math.abs(mesh.position.x - rest.x) < 0.01 && Math.abs(mesh.position.z - rest.z) < 0.01;
            if (onSquare && !this.isTweening(mesh) && this.pointer?.mesh !== mesh) {
                mesh.position.y = TILE_TOP + (lifted ? LIFT : 0);
            }
        });
        this.requestRender();
    }

    isTweening(mesh) {
        for (const tween of this.tweens) if (tween.mesh === mesh) return true;
        return false;
    }

    /** Shows a suggested move as framed squares and an arrow; null hides it. */
    setHint(move) {
        this.hint = move ? { from: move.from, to: move.to } : null;
        this.refreshOverlays();
    }

    updateHintArrow() {
        if (this.hintArrow) {
            this.board.remove(this.hintArrow);
            this.hintArrow.geometry.dispose();
            this.hintArrow = null;
        }
        if (!this.hint) return;
        const from = squareToWorld(this.hint.from);
        const to = squareToWorld(this.hint.to);
        const dx = to.x - from.x;
        const dz = to.z - from.z;
        const length = Math.hypot(dx, dz);
        if (length < 0.5) return;
        const shaft = 0.075;
        const head = 0.32;
        const start = 0.28;
        const end = length - 0.2;
        const shape = new Shape();
        shape.moveTo(start, -shaft);
        shape.lineTo(end - head, -shaft);
        shape.lineTo(end - head, -head * 0.62);
        shape.lineTo(end, 0);
        shape.lineTo(end - head, head * 0.62);
        shape.lineTo(end - head, shaft);
        shape.lineTo(start, shaft);
        shape.closePath();
        const geometry = new ShapeGeometry(shape);
        // Shape x runs along the move; turn it from the board's +x onto the move.
        geometry.rotateX(-Math.PI / 2);
        geometry.rotateY(-Math.atan2(dz, dx));
        geometry.translate(from.x, TILE_TOP + 0.012, from.z);
        this.hintArrow = new Mesh(geometry, this.overlayMaterials.hint);
        this.hintArrow.renderOrder = 6;
        this.board.add(this.hintArrow);
    }

    /** The check glow breathes; the selection's light pool shimmers a little. */
    pulseOverlays(time) {
        let animating = false;
        const check = this.overlays.check;
        if (check.visible) {
            const wave = this.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(time * 0.0055);
            this.overlayMaterials.glow.opacity = 0.62 + wave * 0.38;
            check.scale.setScalar(0.92 + wave * 0.16);
            animating = !this.reducedMotion;
        }
        const pool = this.overlays.pool;
        if (pool.visible && !this.reducedMotion) {
            this.overlayMaterials.pool.opacity = 0.34 + Math.sin(time * 0.004) * 0.06;
            animating = true;
        }
        // About 30 frames a second is plenty for a glow, and the shadows stay as they are.
        if (animating && time - (this.lastPulseAt || 0) >= 33) {
            this.lastPulseAt = time;
            this.requestRender(false);
        }
    }

    // --- Camera --------------------------------------------------------------------------------

    /** Keeps the board (and the captured pieces when there is room) in frame. */
    fitDistance(includeTrays) {
        const halfBoard = FRAME_SIZE / 2;
        const halfWidth = includeTrays ? TRAY_X + 0.9 : halfBoard;
        const points = [];
        [-1, 1].forEach(sx => [-1, 1].forEach(sz => {
            points.push(new Vector3(sx * halfBoard, 0, sz * halfBoard));
            points.push(new Vector3(sx * halfBoard, GROUND_Y, sz * halfBoard));
            points.push(new Vector3(sx * 3.5, 1.5, sz * 3.5));
            if (includeTrays) points.push(new Vector3(sx * halfWidth, GROUND_Y + 0.9, sz * 3.4));
        }));
        const direction = this.viewDirection();
        let low = 4;
        let high = 80;
        for (let i = 0; i < 24; i++) {
            const mid = (low + high) / 2;
            this.placeCamera(direction, mid);
            const inside = points.every(point => {
                const projected = point.clone().project(this.camera);
                return Math.abs(projected.x) <= 0.95 && Math.abs(projected.y) <= 0.93 && projected.z < 1;
            });
            if (inside) high = mid; else low = mid;
        }
        return high;
    }

    viewDirection() {
        const { azimuth, elevation } = this.view;
        return new Vector3(
            Math.sin(azimuth) * Math.cos(elevation),
            Math.sin(elevation),
            Math.cos(azimuth) * Math.cos(elevation)
        );
    }

    placeCamera(direction, distance) {
        this.camera.position.copy(this.view.target).addScaledVector(direction, distance);
        this.camera.lookAt(this.view.target);
        this.camera.updateMatrixWorld();
        this.camera.updateProjectionMatrix();
    }

    updateCamera() {
        const aspect = this.camera.aspect;
        const traysInFrame = aspect >= 1.22;
        if (traysInFrame !== this.traysInFrame) {
            this.traysInFrame = traysInFrame;
            // On narrow screens the captured pieces live only in the page's lists.
            ['w', 'b'].forEach(capturer => this.trays[capturer].forEach(mesh => { mesh.visible = traysInFrame; }));
        }
        const distance = this.fitDistance(this.traysInFrame) * this.view.zoom;
        this.placeCamera(this.viewDirection(), distance);
        this.requestRender();
    }

    resize() {
        const width = this.host.clientWidth || 1;
        const height = this.host.clientHeight || 1;
        this.renderer.setSize(width, height, false);
        this.camera.aspect = width / height;
        this.camera.updateProjectionMatrix();
        this.updateCamera();
    }

    orbit(dx, dy) {
        this.view.azimuth -= dx * 0.0085;
        this.view.elevation = Math.min(ELEVATION_MAX, Math.max(ELEVATION_MIN, this.view.elevation + dy * 0.0065));
        this.updateCamera();
    }

    zoomBy(factor) {
        this.view.zoom = Math.min(1.45, Math.max(0.7, this.view.zoom * factor));
        this.updateCamera();
    }

    /** Turns the camera to a side ('w' or 'b') and/or a preset ('3d' or 'top'). */
    setView({ orientation = this.orientation, mode = this.viewMode || '3d', animate = true } = {}) {
        this.orientation = orientation;
        this.viewMode = mode;
        const targetAzimuth = orientation === 'w' ? 0 : Math.PI;
        // Turn the short way round from wherever the player left the camera.
        let delta = (targetAzimuth - this.view.azimuth) % (Math.PI * 2);
        if (delta > Math.PI) delta -= Math.PI * 2;
        if (delta < -Math.PI) delta += Math.PI * 2;
        const targetElevation = mode === 'top' ? TOP_ELEVATION : DEFAULT_ELEVATION;
        const from = { azimuth: this.view.azimuth, elevation: this.view.elevation, zoom: this.view.zoom };
        const to = { azimuth: this.view.azimuth + delta, elevation: targetElevation, zoom: 1 };
        if (!animate) {
            Object.assign(this.view, to);
            this.updateCamera();
            return;
        }
        this.cameraTween = { from, to, start: null, duration: 650 };
        this.requestRender();
    }

    stepCamera(time) {
        const tween = this.cameraTween;
        if (tween.start === null) tween.start = time;
        const t = Math.min(1, (time - tween.start) / tween.duration);
        const eased = easeInOut(t);
        ['azimuth', 'elevation', 'zoom'].forEach(key => {
            this.view[key] = tween.from[key] + (tween.to[key] - tween.from[key]) * eased;
        });
        if (t >= 1) this.cameraTween = null;
        this.updateCamera();
    }

    // --- Loop ------------------------------------------------------------------------------------

    /** Asks for a frame; `shadows: false` when nothing that casts a shadow moved. */
    requestRender(shadows = true) {
        this.needsRender = true;
        if (shadows) this.shadowsDirty = true;
    }

    loop(time) {
        if (this.disposed) return;
        if (this.cameraTween) this.stepCamera(time);
        if (this.tweens.size) this.stepTweens(time);
        if (this.effects.size) this.stepEffects(time);
        this.pulseOverlays(time);
        if (this.needsRender && this.ready) {
            this.needsRender = false;
            this.renderer.shadowMap.needsUpdate = this.shadowsDirty;
            this.shadowsDirty = false;
            this.renderer.render(this.scene, this.camera);
        }
        this.frame = requestAnimationFrame(this.loop);
    }

    // --- Input -------------------------------------------------------------------------------------

    bindInput() {
        const canvas = this.canvas;
        this.handlers = {
            down: event => this.onPointerDown(event),
            move: event => this.onPointerMove(event),
            up: event => this.onPointerUp(event),
            leave: () => this.setHover(null),
            wheel: event => this.onWheel(event),
            key: event => this.onKeyDown(event),
            blur: () => {
                this.cursorVisible = false;
                this.refreshOverlays();
            }
        };
        canvas.addEventListener('pointerdown', this.handlers.down);
        canvas.addEventListener('pointermove', this.handlers.move);
        canvas.addEventListener('pointerup', this.handlers.up);
        canvas.addEventListener('pointercancel', this.handlers.up);
        canvas.addEventListener('pointerleave', this.handlers.leave);
        canvas.addEventListener('wheel', this.handlers.wheel, { passive: false });
        canvas.addEventListener('keydown', this.handlers.key);
        canvas.addEventListener('blur', this.handlers.blur);
    }

    pointerRay(event) {
        const rect = this.canvas.getBoundingClientRect();
        const ndc = new Vector2(
            ((event.clientX - rect.left) / rect.width) * 2 - 1,
            -((event.clientY - rect.top) / rect.height) * 2 + 1
        );
        this.scene.updateMatrixWorld();
        this.camera.updateMatrixWorld();
        this.raycaster.setFromCamera(ndc, this.camera);
        return this.raycaster;
    }

    /** The square under the pointer: a piece's pick drum wins over the tile behind it. */
    squareAt(event) {
        const raycaster = this.pointerRay(event);
        const pickers = [...this.pieces.values()].map(mesh => mesh.userData.picker).filter(Boolean);
        const hit = raycaster.intersectObjects([...pickers, ...this.tiles], false)[0];
        if (!hit) return null;
        const piece = hit.object.userData.piece;
        return (piece ? piece.userData.square : hit.object.userData.square) || null;
    }

    /** Client coordinates of a point above a square (for tests and overlays). */
    screenPoint(square, height = 0.3) {
        const { x, z } = squareToWorld(square);
        this.camera.updateMatrixWorld();
        const projected = new Vector3(x, TILE_TOP + height, z).project(this.camera);
        const rect = this.canvas.getBoundingClientRect();
        return { x: rect.left + ((projected.x + 1) / 2) * rect.width, y: rect.top + ((1 - projected.y) / 2) * rect.height };
    }

    /**
     * Can the player pick and move now? A piece still landing does not block it
     * (the position it shows is already the new one); a turning camera does,
     * because the squares move under the pointer.
     */
    canAct() {
        return this.ready && this.interactive() && !this.cameraTween;
    }

    onPointerDown(event) {
        if (event.button !== 0 || this.pointer) return;
        const square = this.squareAt(event);
        const act = this.canAct();
        let intent = 'orbit';
        if (act && square && this.selected && this.isTarget(square)) intent = 'target';
        else if (act && square && this.selectable(square)) intent = 'piece';
        this.pointer = {
            id: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            lastX: event.clientX,
            lastY: event.clientY,
            square,
            intent,
            mode: null,
            mesh: null
        };
        this.capturePointer('set', event.pointerId);
    }

    onPointerMove(event) {
        const pointer = this.pointer;
        if (!pointer) {
            // Hover picking is throttled to about one ray per frame.
            const now = event.timeStamp || 0;
            if (now - (this.lastHoverAt || 0) < 32) return;
            this.lastHoverAt = now;
            this.setHover(this.canAct() ? this.squareAt(event) : null);
            return;
        }
        if (event.pointerId !== pointer.id) return;
        const dx = event.clientX - pointer.startX;
        const dy = event.clientY - pointer.startY;
        if (!pointer.mode) {
            if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
            if (pointer.intent === 'piece') {
                pointer.mode = 'drag';
                this.select(pointer.square);
                pointer.mesh = this.pieces.get(pointer.square) || null;
                this.canvas.classList.add('is-dragging-piece');
            } else {
                pointer.mode = 'orbit';
                this.canvas.classList.add('is-orbiting');
            }
        }
        if (pointer.mode === 'orbit') {
            this.orbit(event.clientX - pointer.lastX, event.clientY - pointer.lastY);
        } else if (pointer.mesh) {
            const point = new Vector3();
            if (this.pointerRay(event).ray.intersectPlane(this.dragPlane, point)) {
                const limit = 4.4;
                const mesh = pointer.mesh;
                const x = Math.max(-limit, Math.min(limit, point.x));
                const z = Math.max(-limit, Math.min(limit, point.z));
                // The carried piece swings a little behind the hand.
                if (!this.reducedMotion) {
                    const vx = x - mesh.position.x;
                    const vz = z - mesh.position.z;
                    const speed = Math.min(1, Math.hypot(vx, vz) * 3);
                    const length = Math.hypot(vx, vz) || 1;
                    this.lean(mesh, vx / length, vz / length, -0.18 * speed);
                }
                mesh.position.set(x, DRAG_HEIGHT, z);
                this.setHover(worldToSquare(point.x, point.z));
                this.requestRender();
            }
        }
        pointer.lastX = event.clientX;
        pointer.lastY = event.clientY;
    }

    onPointerUp(event) {
        const pointer = this.pointer;
        if (!pointer || event.pointerId !== pointer.id) return;
        this.pointer = null;
        this.capturePointer('release', event.pointerId);
        this.canvas.classList.remove('is-dragging-piece', 'is-orbiting');
        if (pointer.mode === 'drag') {
            const drop = this.hovered;
            this.setHover(null);
            if (pointer.mesh) this.lean(pointer.mesh, 0, 0, 0);
            if (drop && drop !== pointer.square && this.isTarget(drop)) {
                this.onMove({ from: pointer.square, to: drop });
            } else if (pointer.mesh) {
                const back = this.restPosition(pointer.square);
                back.y += LIFT;
                this.tweenPiece(pointer.mesh, back, { duration: 180, arc: 0.05 }).then(() => this.refreshOverlays());
            }
            return;
        }
        if (pointer.mode === 'orbit') return;
        this.activateSquare(pointer.square, pointer.intent);
    }

    /** A click or Enter on a square: pick a piece, move the picked one, or let go. */
    activateSquare(square, intent = null) {
        if (!square) {
            this.clearSelection();
            return;
        }
        const act = this.canAct();
        const resolved = intent || (act && this.selected && this.isTarget(square) ? 'target'
            : act && this.selectable(square) ? 'piece' : 'none');
        if (resolved === 'target' && this.selected) {
            this.onMove({ from: this.selected, to: square });
        } else if (resolved === 'piece') {
            if (this.selected === square) this.clearSelection();
            else this.select(square);
        } else {
            this.clearSelection();
        }
    }

    capturePointer(action, pointerId) {
        try {
            this.canvas[`${action}PointerCapture`]?.(pointerId);
        } catch { /* Dragging still works without capture. */ }
    }

    setHover(square) {
        if (this.hovered === square) return;
        this.hovered = square;
        const own = square && this.canAct() && this.selectable(square);
        const target = square && this.isTarget(square);
        this.canvas.classList.toggle('is-pointing', Boolean(own || target));
        this.refreshOverlays();
    }

    onWheel(event) {
        // Ctrl + wheel (and trackpad pinch) zooms; a plain wheel scrolls the page.
        if (!event.ctrlKey) return;
        event.preventDefault();
        this.zoomBy(Math.exp(event.deltaY * 0.0022));
    }

    onKeyDown(event) {
        const steps = {
            ArrowUp: [0, 1],
            ArrowDown: [0, -1],
            ArrowLeft: [-1, 0],
            ArrowRight: [1, 0]
        };
        if (steps[event.code]) {
            event.preventDefault();
            const [df, dr] = steps[event.code];
            const flip = this.orientation === 'b' ? -1 : 1;
            const start = this.cursor || this.selected || (this.orientation === 'w' ? 'e2' : 'e7');
            let file = start.charCodeAt(0) - 97;
            let rank = Number(start[1]) - 1;
            if (this.cursorVisible) {
                file = Math.max(0, Math.min(7, file + df * flip));
                rank = Math.max(0, Math.min(7, rank + dr * flip));
            }
            this.cursor = FILES[file] + (rank + 1);
            this.cursorVisible = true;
            this.refreshOverlays();
            this.onCursor(this.cursor);
            return;
        }
        if (event.code === 'Enter' || event.code === 'Space' || event.code === 'NumpadEnter') {
            event.preventDefault();
            if (!this.cursorVisible) {
                this.cursor = this.cursor || this.selected || (this.orientation === 'w' ? 'e2' : 'e7');
                this.cursorVisible = true;
                this.refreshOverlays();
                this.onCursor(this.cursor);
                return;
            }
            this.activateSquare(this.cursor);
            return;
        }
        if (event.code === 'Escape' && this.selected) {
            event.preventDefault();
            event.stopPropagation();
            this.clearSelection();
        }
    }

    // --- Teardown ------------------------------------------------------------------------------

    dispose() {
        this.disposed = true;
        if (this.frame !== null) cancelAnimationFrame(this.frame);
        this.tweens.forEach(tween => clearTimeout(tween.timer));
        this.tweens.clear();
        this.effects.clear();
        this.resizeObserver?.disconnect();
        const canvas = this.canvas;
        canvas.removeEventListener('pointerdown', this.handlers.down);
        canvas.removeEventListener('pointermove', this.handlers.move);
        canvas.removeEventListener('pointerup', this.handlers.up);
        canvas.removeEventListener('pointercancel', this.handlers.up);
        canvas.removeEventListener('pointerleave', this.handlers.leave);
        canvas.removeEventListener('wheel', this.handlers.wheel);
        canvas.removeEventListener('keydown', this.handlers.key);
        canvas.removeEventListener('blur', this.handlers.blur);
        this.hintArrow?.geometry.dispose();
        this.disposables.forEach(geometry => geometry.dispose());
        Object.values(this.overlayGeometries).forEach(geometry => geometry.dispose());
        Object.values(this.overlayMaterials).forEach(material => material.dispose());
        Object.values(this.pieceGeometries).forEach(geometry => geometry.dispose());
        this.pickGeometry.dispose();
        this.pickMaterial.dispose();
        Object.values(this.materials).forEach(material => material.dispose());
        new Set(Object.values(this.pieceMaterials).flat()).forEach(material => material.dispose());
        Object.values(this.textures).forEach(texture => texture.dispose());
        this.environment.dispose();
        this.renderer.dispose();
        this.renderer.forceContextLoss?.();
        canvas.remove();
    }
}

export const CHESS_BOARD_CONSTANTS = Object.freeze({ TILE_TOP, GROUND_Y, PIECE_HEIGHTS });
