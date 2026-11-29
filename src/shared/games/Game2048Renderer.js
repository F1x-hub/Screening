import {
    AdditiveBlending,
    BackSide,
    BoxGeometry,
    CanvasTexture,
    Color,
    DirectionalLight,
    ExtrudeGeometry,
    Group,
    HemisphereLight,
    Mesh,
    MeshBasicMaterial,
    MeshPhysicalMaterial,
    NeutralToneMapping,
    NormalBlending,
    PerspectiveCamera,
    Plane,
    PlaneGeometry,
    PMREMGenerator,
    Raycaster,
    Scene,
    Shape,
    ShapeGeometry,
    SRGBColorSpace,
    Vector2,
    Vector3,
    WebGLRenderer
} from '../../../libs/three.games.min.js';
import { fitCameraToPoints } from './cameraFit.js';

/**
 * WebGL view of 2048: heavy glossy blocks that hover over their own soft
 * shadows above shallow nests pressed into a bare floor. There is no board and
 * no frame: the grid is only the sixteen nests. The bigger the value, the
 * taller the block, the higher it floats, the brighter it glows and the wider
 * and fainter its shadow. Blocks bob gently, glide when they move (leaning
 * into the slide), drop in from above when they appear and jump when they
 * merge; the ones under the pointer rise toward it.
 *
 * The renderer never owns the game. `Game2048` keeps the grid and rules; it
 * shows a move with `animateMove()` and the settled grid with `sync()`.
 * Block colours are game content (docs/design-system.md, exception 3); only
 * the floor follows the page theme.
 */

const CELL = 1;
const BLOCK = 0.82;
const BEVEL = 0.07;
const FACE = BLOCK - BEVEL * 2;
// 2048 is seen straight on from the front and above: the floor leans 36° back from
// the view and is not turned, so the board stays square to the screen. A long lens
// (VIEW_FOV) keeps the far row nearly as large as the near one.
const VIEW_TILT = (-36 * Math.PI) / 180;
const VIEW_SPIN = 0;
const VIEW_FOV = 22;
// Tallest point of a block above the floor (hover, bob and a merge's jump included).
const VIEW_TOP = 0.8;
const BOB_FRAME_MS = 33;
const FONT_STACK = 'Outfit, "Segoe UI", system-ui, sans-serif';

const THEMES = Object.freeze({
    // nestFill tints the inside of a nest so the empty board reads on the dark floor.
    dark: { floor: '#0b0c10', nest: [0, 0, 0], nestLight: [255, 255, 255], nestAlpha: 0.55, nestFill: [[255, 255, 255], 0.06], shadow: 0.32, glow: true },
    light: { floor: '#e6e6ea', nest: [70, 72, 84], nestLight: [255, 255, 255], nestAlpha: 0.32, nestFill: null, shadow: 0.38, glow: false }
});

/** Steps above 2: 2 → 0, 4 → 1, 2048 → 10. */
const rankOf = value => Math.max(0, Math.log2(Math.max(2, value)) - 1);
/** Block body height, hover height and glow grow with the value. */
const heightOf = value => 0.24 + Math.min(11, rankOf(value)) * 0.03;
const hoverOf = value => 0.1 + Math.min(11, rankOf(value)) * 0.022;

function roundedRectShape(size, radius) {
    const half = size / 2;
    const shape = new Shape();
    shape.moveTo(-half + radius, -half);
    shape.lineTo(half - radius, -half);
    shape.quadraticCurveTo(half, -half, half, -half + radius);
    shape.lineTo(half, half - radius);
    shape.quadraticCurveTo(half, half, half - radius, half);
    shape.lineTo(-half + radius, half);
    shape.quadraticCurveTo(-half, half, -half, half - radius);
    shape.lineTo(-half, -half + radius);
    shape.quadraticCurveTo(-half, -half, -half + radius, -half);
    return shape;
}

/** A rounded-square outline, for the flash that rings a merge. */
function outlineShape(size, width, radius) {
    const shape = roundedRectShape(size, radius);
    shape.holes.push(roundedRectShape(size - width * 2, Math.max(0.01, radius - width)));
    return shape;
}

/** A bevelled block whose bottom rests on z = 0. */
function blockGeometry(height) {
    const depth = Math.max(0.01, height - BEVEL * 2);
    const geometry = new ExtrudeGeometry(roundedRectShape(BLOCK - BEVEL * 2, 0.1), {
        depth,
        bevelEnabled: true,
        bevelThickness: BEVEL,
        bevelSize: BEVEL,
        bevelSegments: 5,
        curveSegments: 6
    });
    geometry.translate(0, 0, BEVEL);
    return geometry;
}

/** A soft rounded-square blot: the shadow a block casts straight down. */
function shadowTexture(doc) {
    const size = 128;
    const canvas = doc.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    // Used as an alpha map, which reads the green channel: white is opaque.
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, size, size);
    ctx.filter = `blur(${Math.round(size * 0.09)}px)`;
    ctx.fillStyle = '#ffffff';
    const inset = size * 0.24;
    ctx.beginPath();
    ctx.roundRect(inset, inset, size - inset * 2, size - inset * 2, size * 0.12);
    ctx.fill();
    return new CanvasTexture(canvas);
}

/**
 * A shallow nest pressed into the floor: darker inside, its far rim in shade
 * and its near rim catching the light, so it reads as a dip with no geometry.
 */
function nestTexture(doc, theme) {
    const size = 128;
    const canvas = doc.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const rgba = ([r, g, b], a) => `rgba(${r}, ${g}, ${b}, ${a})`;
    const inset = size * 0.08;
    const radius = size * 0.16;
    const nest = () => {
        ctx.beginPath();
        ctx.roundRect(inset, inset, size - inset * 2, size - inset * 2, radius);
    };
    nest();
    ctx.fillStyle = theme.nestFill ? rgba(...theme.nestFill) : rgba(theme.nest, theme.nestAlpha * 0.6);
    ctx.fill();
    ctx.save();
    nest();
    ctx.clip();
    // Inner shade from the far (top) edge, a lit lip on the near (bottom) edge.
    const shade = ctx.createLinearGradient(0, inset, 0, size - inset);
    shade.addColorStop(0, rgba(theme.nest, theme.nestAlpha));
    shade.addColorStop(0.35, rgba(theme.nest, 0));
    shade.addColorStop(0.86, rgba(theme.nestLight, 0));
    shade.addColorStop(1, rgba(theme.nestLight, 0.16));
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, size, size);
    ctx.restore();
    if (theme.nestFill) {
        // A faint rim outlines each nest on the dark floor.
        nest();
        ctx.lineWidth = 2;
        ctx.strokeStyle = rgba(theme.nestLight, 0.1);
        ctx.stroke();
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}

/** Soft studio light for the gloss: a dim room with two soft boxes and a strip. */
function studioEnvironment(renderer) {
    const pmrem = new PMREMGenerator(renderer);
    const room = new Scene();
    const disposables = [];
    const roomGeometry = new BoxGeometry(20, 20, 20);
    const roomMaterial = new MeshBasicMaterial({ color: new Color(0.1, 0.105, 0.12), side: BackSide });
    disposables.push(roomGeometry, roomMaterial);
    room.add(new Mesh(roomGeometry, roomMaterial));
    const panel = (width, height, position, intensity) => {
        const geometry = new PlaneGeometry(width, height);
        const material = new MeshBasicMaterial({ color: new Color(intensity, intensity, intensity * 1.03) });
        disposables.push(geometry, material);
        const mesh = new Mesh(geometry, material);
        mesh.position.set(...position);
        mesh.lookAt(0, 0, 0);
        room.add(mesh);
    };
    panel(9, 5, [-3, 5, 8], 5);
    panel(4, 8, [8, -2, 4], 1.6);
    panel(14, 1.2, [0, 9, 3], 3);
    const target = pmrem.fromScene(room, 0.03);
    disposables.forEach(item => item.dispose());
    pmrem.dispose();
    return target;
}

/** Relative luminance of a hex colour, for picking the number's ink. */
function luminance(hex) {
    const color = new Color(hex);
    return 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
}

const easeOutCubic = t => 1 - (1 - t) ** 3;
const easeInOutSine = t => -(Math.cos(Math.PI * t) - 1) / 2;

export class Game2048Renderer {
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
     * @param {HTMLElement} host - the board wrapper; the canvas fills it
     * @param {{ size?: number, colorFor: (value: number) => string,
     *   fontSize: (value: number, tileSize: number) => number, onContextLost?: () => void,
     *   before?: Element | null }} options
     */
    constructor(host, { size = 4, colorFor, fontSize, onContextLost, before = null }) {
        this.host = host;
        this.doc = host.ownerDocument || globalThis.document;
        this.size = size;
        this.colorFor = colorFor;
        this.fontSize = fontSize;
        this.disposed = false;
        this.needsRender = true;
        this.frame = null;
        this.tiles = [];
        this.pool = [];
        this.flashes = [];
        this.slide = null;
        this.lastTime = null;
        this.lastBobAt = 0;
        this.pointer = null;
        this.reducedMotion = Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

        this.renderer = new WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'low-power' });
        this.renderer.outputColorSpace = SRGBColorSpace;
        this.renderer.toneMapping = NeutralToneMapping;
        this.renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
        this.canvas = this.renderer.domElement;
        this.canvas.className = 'game-2048-canvas';
        this.canvas.setAttribute('aria-hidden', 'true');
        host.insertBefore(this.canvas, before);
        this.onContextLost = event => {
            event.preventDefault?.();
            onContextLost?.();
        };
        this.canvas.addEventListener('webglcontextlost', this.onContextLost);

        this.scene = new Scene();
        this.environment = studioEnvironment(this.renderer);
        this.scene.environment = this.environment.texture;
        this.scene.environmentIntensity = 0.6;
        this.camera = new PerspectiveCamera(VIEW_FOV, 1, 0.1, 200);

        this.field = new Group();
        this.field.rotation.x = VIEW_TILT;
        this.field.rotation.z = VIEW_SPIN;
        this.scene.add(this.field);
        this.buildLights();
        this.blockGeometries = new Map();
        this.textures = new Map();
        this.tileMaterials = new Map();
        this.faceMaterials = new Map();
        this.faceGeometry = new PlaneGeometry(FACE, FACE);
        this.flashGeometry = new ShapeGeometry(outlineShape(BLOCK, 0.05, 0.16), 4);
        this.shadowGeometry = new PlaneGeometry(1.5, 1.5);
        this.shadowMap = shadowTexture(this.doc);
        this.buildNests();

        this.raycaster = new Raycaster();
        this.floorPlane = new Plane(new Vector3(0, 0, 1), 0);
        this.applyTheme();
        this.themeObserver = typeof MutationObserver === 'function' ? new MutationObserver(() => this.applyTheme()) : null;
        [this.doc.documentElement, this.doc.body].filter(Boolean).forEach(element => {
            this.themeObserver?.observe(element, { attributes: true, attributeFilter: ['class'] });
        });
        // Numbers are drawn into textures; redraw them once the page font arrives.
        this.doc.fonts?.ready?.then(() => {
            if (this.disposed) return;
            this.textures.forEach((texture, value) => {
                this.drawNumber(texture.image, value);
                texture.needsUpdate = true;
            });
            this.requestRender();
        });

        this.handlers = {
            move: event => this.onPointerMove(event),
            leave: () => { this.pointer = null; }
        };
        host.addEventListener('pointermove', this.handlers.move);
        host.addEventListener('pointerleave', this.handlers.leave);
        this.resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.resize()) : null;
        this.resizeObserver?.observe(host);
        this.resize();
        this.loop = this.loop.bind(this);
        this.frame = requestAnimationFrame(this.loop);
    }

    // --- Scene ------------------------------------------------------------------------------------

    buildLights() {
        this.hemisphere = new HemisphereLight('#ffffff', '#24262d', 0.6);
        this.scene.add(this.hemisphere);
        const key = new DirectionalLight('#fff6ea', 2.2);
        key.position.set(-2.5, 4, 8);
        this.scene.add(key);
        const rim = new DirectionalLight('#c9d6ff', 0.8);
        rim.position.set(4, 5, -2);
        this.scene.add(rim);
    }

    /** Sixteen shallow nests in the floor: the whole board. */
    buildNests() {
        this.nestGeometry = new PlaneGeometry(CELL * 0.98, CELL * 0.98);
        this.nestMaterial = new MeshBasicMaterial({ transparent: true, depthWrite: false });
        for (let y = 0; y < this.size; y++) {
            for (let x = 0; x < this.size; x++) {
                const nest = new Mesh(this.nestGeometry, this.nestMaterial);
                nest.position.set(...this.cellPosition(x, y), 0.001);
                this.field.add(nest);
            }
        }
        this.tileLayer = new Group();
        this.field.add(this.tileLayer);
    }

    cellPosition(x, y) {
        const offset = (this.size - 1) / 2;
        return [(x - offset) * CELL, (offset - y) * CELL];
    }

    currentTheme() {
        const root = this.doc.documentElement;
        const body = this.doc.body;
        return body?.classList.contains('light-theme') || root?.classList.contains('light-theme') ? 'light' : 'dark';
    }

    applyTheme() {
        const name = this.currentTheme();
        if (this.themeName === name) return;
        this.themeName = name;
        const theme = THEMES[name];
        this.theme = theme;
        this.renderer.setClearColor(new Color(theme.floor), 1);
        this.hemisphere.groundColor.set(theme.floor);
        this.nestMaterial.map?.dispose();
        this.nestMaterial.map = nestTexture(this.doc, theme);
        this.nestMaterial.needsUpdate = true;
        [...this.tiles, ...this.pool].forEach(tile => this.paintShadow(tile));
        this.requestRender();
    }

    // --- Blocks -----------------------------------------------------------------------------------

    drawNumber(canvas, value) {
        const ctx = canvas.getContext('2d');
        const size = canvas.width;
        ctx.clearRect(0, 0, size, size);
        const light = luminance(this.colorFor(value)) > 0.42;
        ctx.font = `800 ${this.fontSize(value, size)}px ${FONT_STACK}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const text = String(value);
        const y = size / 2 + size * 0.03;
        // A faint lower edge makes the figure read as pressed into the gloss.
        ctx.fillStyle = light ? 'rgba(255, 255, 255, 0.55)' : 'rgba(0, 0, 0, 0.35)';
        ctx.fillText(text, size / 2, y + size * 0.012);
        ctx.fillStyle = light ? '#1d1f26' : '#ffffff';
        ctx.fillText(text, size / 2, y);
    }

    textureFor(value) {
        let texture = this.textures.get(value);
        if (texture) return texture;
        const canvas = this.doc.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256;
        this.drawNumber(canvas, value);
        texture = new CanvasTexture(canvas);
        texture.colorSpace = SRGBColorSpace;
        texture.anisotropy = 4;
        this.textures.set(value, texture);
        return texture;
    }

    geometryFor(value) {
        const height = heightOf(value);
        let geometry = this.blockGeometries.get(height);
        if (!geometry) {
            geometry = blockGeometry(height);
            this.blockGeometries.set(height, geometry);
        }
        return geometry;
    }

    materialFor(value) {
        let material = this.tileMaterials.get(value);
        if (material) return material;
        const color = new Color(this.colorFor(value));
        const gold = value >= 2048;
        const rank = rankOf(value);
        material = new MeshPhysicalMaterial({
            color,
            roughness: gold ? 0.2 : 0.16,
            metalness: gold ? 0.8 : 0,
            clearcoat: 1,
            clearcoatRoughness: 0.05,
            // A heavy, glassy body: a little light gets in under the gloss.
            sheen: gold ? 0 : 0.6,
            sheenColor: color.clone().lerp(new Color('#ffffff'), 0.5),
            sheenRoughness: 0.4,
            emissive: color,
            emissiveIntensity: rank >= 6 ? Math.min(0.42, 0.06 + (rank - 5) * 0.06) : 0
        });
        this.tileMaterials.set(value, material);
        return material;
    }

    faceMaterialFor(value) {
        let material = this.faceMaterials.get(value);
        if (material) return material;
        material = new MeshBasicMaterial({ map: this.textureFor(value), transparent: true, depthWrite: false, toneMapped: false });
        this.faceMaterials.set(value, material);
        return material;
    }

    createTile() {
        const tile = new Group();
        const block = new Group();
        const body = new Mesh(this.geometryFor(2), null);
        const face = new Mesh(this.faceGeometry, null);
        face.renderOrder = 2;
        block.add(body, face);
        const shadow = new Mesh(this.shadowGeometry, new MeshBasicMaterial({
            color: new Color('#000000'),
            alphaMap: this.shadowMap,
            transparent: true,
            depthWrite: false
        }));
        shadow.position.z = 0.002;
        shadow.renderOrder = 1;
        tile.add(shadow, block);
        tile.userData = { block, body, face, shadow, value: 0, pop: null, phase: 0, lift: 0, lean: { x: 0, y: 0 } };
        return tile;
    }

    takeTile(value, x, y) {
        const tile = this.pool.pop() || this.createTile();
        const data = tile.userData;
        data.value = value;
        data.body.geometry = this.geometryFor(value);
        data.body.material = this.materialFor(value);
        data.face.material = this.faceMaterialFor(value);
        data.face.position.z = heightOf(value) + 0.002;
        this.paintShadow(tile);
        data.pop = null;
        data.lean = { x: 0, y: 0 };
        // Each nest bobs to its own beat, so a still board never moves in lockstep.
        data.phase = (x * 1.7 + y * 2.9) % (Math.PI * 2);
        data.block.scale.setScalar(1);
        data.block.rotation.set(0, 0, 0);
        tile.position.z = 0;
        this.tileLayer.add(tile);
        this.tiles.push(tile);
        this.placeTile(tile, x, y);
        return tile;
    }

    releaseTiles() {
        this.tiles.forEach(tile => {
            this.tileLayer.remove(tile);
            this.pool.push(tile);
        });
        this.tiles = [];
    }

    placeTile(tile, x, y) {
        const [px, py] = this.cellPosition(x, y);
        tile.position.x = px;
        tile.position.y = py;
    }

    /**
     * On the light floor a block casts a dark shadow; on the dark floor, where a
     * shadow would vanish, it throws its own colour onto the floor instead.
     */
    paintShadow(tile) {
        const material = tile.userData.shadow.material;
        const glow = Boolean(this.theme?.glow);
        material.color.set(glow && tile.userData.value ? this.colorFor(tile.userData.value) : '#000000');
        const blending = glow ? AdditiveBlending : NormalBlending;
        if (material.blending !== blending) {
            material.blending = blending;
            material.needsUpdate = true;
        }
    }

    /** Higher blocks cast wider, fainter shadows. */
    shadowOpacity(tile, height = hoverOf(tile.userData.value)) {
        return (this.theme?.shadow ?? 0.6) * Math.max(0.25, 1 - height * 1.6);
    }

    /**
     * Shows a settled grid. A `spawned` block drops into its nest, `merged` ones jump.
     * @param {number[][]} grid
     * @param {{ spawned?: { x: number, y: number } | null, merged?: Array<{ x: number, y: number }> }} [changes]
     */
    sync(grid, { spawned = null, merged = [] } = {}) {
        this.slide = null;
        this.releaseTiles();
        const now = performance.now();
        grid.forEach((row, y) => row.forEach((value, x) => {
            if (!value) return;
            const tile = this.takeTile(value, x, y);
            if (spawned && spawned.x === x && spawned.y === y) {
                tile.userData.pop = { kind: 'spawn', start: now + 40 };
            } else if (merged.some(cell => cell.x === x && cell.y === y)) {
                tile.userData.pop = { kind: 'merge', start: now };
                this.flash(x, y, value);
            }
        }));
        this.requestRender();
    }

    /**
     * Glides the moving blocks from their old nests to their new ones over the
     * resting ones. Resolves when they land, even in a hidden tab.
     */
    animateMove(baseGrid, moving, duration, direction = null) {
        return new Promise(resolve => {
            if (this.disposed) { resolve(); return; }
            this.releaseTiles();
            baseGrid.forEach((row, y) => row.forEach((value, x) => {
                if (value) this.takeTile(value, x, y);
            }));
            const sliders = moving.map(move => {
                const tile = this.takeTile(move.value, move.fromX, move.fromY);
                // A gliding block leans into its slide and rides over the one it joins.
                if (direction && !this.reducedMotion) tile.userData.lean = { x: direction.dy * 0.22, y: direction.dx * 0.22 };
                tile.userData.riding = true;
                return { tile, from: this.cellPosition(move.fromX, move.fromY), to: this.cellPosition(move.toX, move.toY) };
            });
            const slide = { sliders, start: null, duration: Math.max(1, duration), resolve, timer: null };
            slide.timer = setTimeout(() => this.finishSlide(slide), slide.duration + 150);
            this.slide = slide;
            this.requestRender();
        });
    }

    finishSlide(slide) {
        if (this.slide !== slide) return;
        clearTimeout(slide.timer);
        slide.sliders.forEach(({ tile, to }) => {
            tile.position.x = to[0];
            tile.position.y = to[1];
            tile.userData.riding = false;
        });
        this.slide = null;
        this.requestRender();
        slide.resolve();
    }

    stepSlide(time) {
        const slide = this.slide;
        if (slide.start === null) slide.start = time;
        const t = Math.min(1, (time - slide.start) / slide.duration);
        const eased = easeOutCubic(t);
        slide.sliders.forEach(({ tile, from, to }) => {
            tile.position.x = from[0] + (to[0] - from[0]) * eased;
            tile.position.y = from[1] + (to[1] - from[1]) * eased;
        });
        if (t >= 1) this.finishSlide(slide);
        this.requestRender();
    }

    /**
     * Places every block for this frame: hover by value, a slow bob, the lift
     * toward the pointer, the drop-in of a new block and the jump of a merge.
     * Returns true while anything still moves on its own.
     */
    stepBlocks(time, dt) {
        let active = false;
        const pointer = this.pointer;
        this.tiles.forEach(tile => {
            const data = tile.userData;
            const block = data.block;
            let hover = hoverOf(data.value);
            if (!this.reducedMotion) hover += Math.sin(time / 1000 * 1.7 + data.phase) * 0.018;
            // Blocks within reach of the pointer rise toward it.
            let liftTarget = 0;
            if (pointer && !this.reducedMotion) {
                const distance = Math.hypot(tile.position.x - pointer.x, tile.position.y - pointer.y);
                liftTarget = Math.max(0, 1 - distance / 1.4) ** 2 * 0.16;
            }
            data.lift += (liftTarget - data.lift) * Math.min(1, dt * 12);
            if (Math.abs(liftTarget - data.lift) > 1e-3) active = true;
            hover += data.lift;
            if (data.riding) hover += 0.06;

            let scale = 1;
            let jump = 0;
            const pop = data.pop;
            if (pop) {
                const elapsed = (time - pop.start) / 1000;
                active = true;
                if (pop.kind === 'spawn') {
                    // Drops from above into its nest, overshoots and settles.
                    const t = Math.min(1, Math.max(0, elapsed) / (this.reducedMotion ? 0.12 : 0.36));
                    const fall = this.reducedMotion ? 0 : (1 - easeOutCubic(Math.min(1, t * 1.6))) * 1.4;
                    const settle = this.reducedMotion || t < 0.62 ? 0 : -Math.sin((t - 0.62) / 0.38 * Math.PI) * 0.05;
                    jump = fall + settle;
                    scale = elapsed < 0 ? 0.001 : Math.min(1, 0.4 + t * 1.5);
                    if (t >= 1) data.pop = null;
                } else {
                    const limit = this.reducedMotion ? 0.12 : 0.5;
                    if (!this.reducedMotion && elapsed >= 0) {
                        jump = Math.max(0, Math.sin(Math.min(1, elapsed / 0.3) * Math.PI)) * 0.32;
                        scale = 1 + Math.exp(-elapsed / 0.12) * Math.sin(elapsed * Math.PI * 2 * 4) * 0.12;
                        block.rotation.z = Math.exp(-elapsed / 0.15) * Math.sin(elapsed * Math.PI * 2 * 3) * 0.12;
                    }
                    if (elapsed >= limit) {
                        block.rotation.z = 0;
                        data.pop = null;
                    }
                }
            }
            block.position.z = hover + jump;
            block.scale.setScalar(Math.max(0.001, scale));
            // A leaning block straightens up after its slide.
            data.lean.x *= Math.max(0, 1 - dt * 7);
            data.lean.y *= Math.max(0, 1 - dt * 7);
            block.rotation.x = data.lean.x;
            block.rotation.y = data.lean.y;
            if (Math.abs(data.lean.x) + Math.abs(data.lean.y) > 1e-3) active = true;

            const height = hover + jump;
            data.shadow.scale.setScalar(0.85 + height * 0.9);
            data.shadow.material.opacity = this.shadowOpacity(tile, height) * Math.min(1, scale);
        });
        return active;
    }

    /** A bright outline that rings out from a merged block. */
    flash(x, y, value) {
        if (this.reducedMotion) return;
        const material = new MeshBasicMaterial({
            color: new Color(this.colorFor(value)).lerp(new Color('#ffffff'), 0.35),
            transparent: true,
            opacity: 0.9,
            depthWrite: false,
            blending: AdditiveBlending,
            toneMapped: false
        });
        const ring = new Mesh(this.flashGeometry, material);
        const [px, py] = this.cellPosition(x, y);
        ring.position.set(px, py, 0.004);
        ring.renderOrder = 3;
        this.tileLayer.add(ring);
        this.flashes.push({ ring, start: performance.now() });
    }

    stepFlashes(time) {
        this.flashes = this.flashes.filter(({ ring, start }) => {
            const t = Math.min(1, (time - start) / 420);
            ring.scale.setScalar(1 + easeOutCubic(t) * 0.5);
            ring.material.opacity = 0.9 * (1 - easeInOutSine(t));
            if (t < 1) return true;
            this.tileLayer.remove(ring);
            ring.material.dispose();
            return false;
        });
        return this.flashes.length > 0;
    }

    // --- Pointer ----------------------------------------------------------------------------------

    onPointerMove(event) {
        if (this.reducedMotion) return;
        const rect = this.canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const ndc = new Vector2(
            ((event.clientX - rect.left) / rect.width) * 2 - 1,
            -((event.clientY - rect.top) / rect.height) * 2 + 1
        );
        this.scene.updateMatrixWorld();
        this.camera.updateMatrixWorld();
        this.raycaster.setFromCamera(ndc, this.camera);
        const hit = new Vector3();
        if (!this.raycaster.ray.intersectPlane(this.floorPlane.clone().applyMatrix4(this.field.matrixWorld), hit)) return;
        const local = this.field.worldToLocal(hit);
        this.pointer = { x: local.x, y: local.y };
        this.requestRender();
    }

    // --- Loop -------------------------------------------------------------------------------------

    resize() {
        const width = this.host.clientWidth || 1;
        const height = this.host.clientHeight || 1;
        this.renderer.setSize(width, height, false);
        this.camera.aspect = width / height;
        this.fitCamera(width, height);
        this.requestRender();
    }

    /** Frames the board, blocks at full height included, in the middle of the view. */
    fitCamera(width, height) {
        const half = (this.size * CELL) / 2 + 0.2;
        this.field.updateMatrixWorld(true);
        const points = [];
        [-half, half].forEach(x => [-half, half].forEach(y => [0, VIEW_TOP].forEach(z => {
            points.push(this.field.localToWorld(new Vector3(x, y, z)));
        })));
        fitCameraToPoints(this.camera, {
            target: new Vector3(0, 0, 0),
            direction: new Vector3(0, 0, 1),
            points,
            width,
            height,
            fillX: 1.7,
            fillY: 1.7,
            near: 2,
            far: 120
        });
    }

    requestRender() {
        this.needsRender = true;
    }

    loop(time) {
        if (this.disposed) return;
        const dt = this.lastTime === null ? 0 : Math.min(0.05, (time - this.lastTime) / 1000);
        this.lastTime = time;
        const now = performance.now();
        if (this.slide) this.stepSlide(time);
        let moving = this.stepBlocks(now, dt);
        moving = this.stepFlashes(now) || moving;
        // The idle bob needs only about 30 frames a second.
        const bob = !this.reducedMotion && this.tiles.length > 0 && now - this.lastBobAt >= BOB_FRAME_MS;
        if (moving || this.needsRender || bob) {
            this.needsRender = false;
            this.lastBobAt = now;
            this.renderer.render(this.scene, this.camera);
        }
        this.frame = requestAnimationFrame(this.loop);
    }

    dispose() {
        this.disposed = true;
        if (this.frame !== null) cancelAnimationFrame(this.frame);
        if (this.slide) {
            clearTimeout(this.slide.timer);
            this.slide = null;
        }
        this.themeObserver?.disconnect();
        this.resizeObserver?.disconnect();
        this.host.removeEventListener('pointermove', this.handlers.move);
        this.host.removeEventListener('pointerleave', this.handlers.leave);
        this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
        this.flashes.forEach(({ ring }) => ring.material.dispose());
        [...this.tiles, ...this.pool].forEach(tile => tile.userData.shadow.material.dispose());
        [this.faceGeometry, this.flashGeometry, this.shadowGeometry, this.nestGeometry, ...this.blockGeometries.values()]
            .forEach(geometry => geometry.dispose());
        this.nestMaterial.map?.dispose();
        [this.nestMaterial, ...this.tileMaterials.values(), ...this.faceMaterials.values()]
            .forEach(material => material.dispose());
        this.textures.forEach(texture => texture.dispose());
        this.shadowMap.dispose();
        this.environment.dispose();
        this.renderer.dispose();
        this.renderer.forceContextLoss?.();
        this.canvas.remove();
    }
}
