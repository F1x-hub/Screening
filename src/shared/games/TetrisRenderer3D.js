import {
    AdditiveBlending,
    BackSide,
    BoxGeometry,
    CanvasTexture,
    Color,
    DirectionalLight,
    EdgesGeometry,
    ExtrudeGeometry,
    Group,
    HemisphereLight,
    InstancedMesh,
    LineBasicMaterial,
    LineSegments,
    Mesh,
    MeshBasicMaterial,
    MeshPhysicalMaterial,
    NeutralToneMapping,
    NormalBlending,
    Object3D,
    PerspectiveCamera,
    PlaneGeometry,
    PMREMGenerator,
    Scene,
    Shape,
    SRGBColorSpace,
    Vector3,
    WebGLRenderer
} from '../../../libs/three.games.min.js';
import { fitCameraToPoints, viewDirection } from './cameraFit.js';

/**
 * WebGL view of Tetris: a well of light hanging in empty space. There is no
 * box around it: its edges are glowing tubes that take the falling piece's
 * colour, its back is a faint grid of light, and dust drifts slowly behind it.
 * The blocks are glossy cubes lit from inside. It is seen from the side, at three
 * quarters, so the well reads as a column. A ghost marks the landing spot,
 * the camera turns with the pointer and the piece, and rotation, landing, hard
 * drops, line clears and the end are animated.
 *
 * It owns no game state. TetrisGame hands it snapshots (`update`) and events
 * (`onRotate`, `onLock`, `onLinesCleared`, `onLevelUp`, `onGameOver`); the
 * animations are only a picture of what the rules already decided. Colours
 * are game content (docs/design-system.md, exception 3).
 */

const BLOCK = 0.9;
const TUBE = 0.06;
const DUST = 110;
const PARTICLES = 260;
const PIECE_LERP_S = 0.045;
const ROTATE_MS = 120;
const BOUNCE_MS = 240;
const CLEAR_FLASH_MS = 130;
const CLEAR_FALL_MS = 260;
const TRAIL_MS = 280;
// Tetris is seen straight from the front, a little above the middle of the well, so
// the column stands upright and square to the screen. A long lens (VIEW_FOV) keeps it
// from tapering; the pointer only sways the view by a couple of degrees.
const VIEW_AZIMUTH = 0;
const VIEW_ELEVATION = (5 * Math.PI) / 180;
const VIEW_FOV = 18;
const LEAN_AZIMUTH = (2 * Math.PI) / 180;
const LEAN_ELEVATION = (1.5 * Math.PI) / 180;

const THEMES = Object.freeze({
    dark: {
        backdropInner: '#121a2c',
        backdropOuter: '#020306',
        gridLine: 'rgba(150, 190, 255, 0.22)',
        gridAdditive: true,
        dust: '#9fb8ff',
        dustOpacity: 0.55,
        glow: 0.38,
        tube: 0.85,
        dead: '#464c58',
        exposure: 1.05,
        env: 0.8
    },
    light: {
        backdropInner: '#ffffff',
        backdropOuter: '#d3dae6',
        gridLine: 'rgba(40, 60, 100, 0.16)',
        gridAdditive: false,
        dust: '#8796b0',
        dustOpacity: 0.35,
        glow: 0.12,
        tube: 0.95,
        dead: '#a7aebb',
        exposure: 1,
        env: 1
    }
});

const clamp01 = value => Math.min(1, Math.max(0, value));
const easeOutCubic = t => 1 - (1 - t) ** 3;
const easeInOutCubic = t => (t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2);
const easeOutBack = t => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;

function roundedRect(width, height, radius) {
    const x = -width / 2;
    const y = -height / 2;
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

/** A rounded box centred on the origin: an extruded rounded rectangle with bevels. */
function roundedBox(width, height, depth, radius, bevel = Math.min(radius, depth / 4)) {
    const geometry = new ExtrudeGeometry(roundedRect(width - bevel * 2, height - bevel * 2, Math.max(0.001, radius - bevel)), {
        depth: Math.max(0.001, depth - bevel * 2),
        bevelEnabled: true,
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelSegments: 3,
        curveSegments: 5
    });
    geometry.center();
    return geometry;
}

function canvasTexture(doc, width, height, paint) {
    const canvas = doc.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    paint(canvas.getContext('2d'), width, height);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}

/** Soft white blob fading out along x and y; tinted by the material colour. */
function glowTexture(doc) {
    return canvasTexture(doc, 128, 32, (ctx, w, h) => {
        const horizontal = ctx.createLinearGradient(0, 0, w, 0);
        horizontal.addColorStop(0, 'rgba(255, 255, 255, 0)');
        horizontal.addColorStop(0.2, 'rgba(255, 255, 255, 1)');
        horizontal.addColorStop(0.8, 'rgba(255, 255, 255, 1)');
        horizontal.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = horizontal;
        ctx.fillRect(0, 0, w, h);
        ctx.globalCompositeOperation = 'destination-in';
        const vertical = ctx.createLinearGradient(0, 0, 0, h);
        vertical.addColorStop(0, 'rgba(255, 255, 255, 0)');
        vertical.addColorStop(0.5, 'rgba(255, 255, 255, 1)');
        vertical.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = vertical;
        ctx.fillRect(0, 0, w, h);
    });
}

/** Transparent at the top, solid at the bottom: the streak a hard drop leaves. */
function trailTexture(doc) {
    return canvasTexture(doc, 16, 128, (ctx, w, h) => {
        const gradient = ctx.createLinearGradient(0, 0, 0, h);
        gradient.addColorStop(0, 'rgba(255, 255, 255, 0)');
        gradient.addColorStop(0.75, 'rgba(255, 255, 255, 0.55)');
        gradient.addColorStop(1, 'rgba(255, 255, 255, 1)');
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, w, h);
    });
}

/** The back of the well: one thin line of light per cell on nothing at all. */
function gridTexture(doc, cols, rows, palette) {
    const unit = 32;
    return canvasTexture(doc, cols * unit, rows * unit, (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        ctx.strokeStyle = palette.gridLine;
        ctx.lineWidth = 2;
        for (let c = 1; c < cols; c++) {
            ctx.beginPath();
            ctx.moveTo(c * unit, 0);
            ctx.lineTo(c * unit, h);
            ctx.stroke();
        }
        for (let r = 1; r < rows; r++) {
            ctx.beginPath();
            ctx.moveTo(0, r * unit);
            ctx.lineTo(w, r * unit);
            ctx.stroke();
        }
    });
}

function backdropTexture(doc, palette) {
    return canvasTexture(doc, 256, 512, (ctx, w, h) => {
        const gradient = ctx.createRadialGradient(w / 2, h * 0.42, 0, w / 2, h * 0.42, h * 0.62);
        gradient.addColorStop(0, palette.backdropInner);
        gradient.addColorStop(1, palette.backdropOuter);
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, w, h);
    });
}

/** A dim room with soft boxes, for reflections on the glossy blocks. */
function studioEnvironment(renderer) {
    const pmrem = new PMREMGenerator(renderer);
    const room = new Scene();
    const disposables = [];
    const roomGeometry = new BoxGeometry(20, 20, 20);
    const roomMaterial = new MeshBasicMaterial({ color: new Color(0.1, 0.11, 0.13), side: BackSide });
    disposables.push(roomGeometry, roomMaterial);
    room.add(new Mesh(roomGeometry, roomMaterial));
    const panel = (width, height, position, intensity, tint = [1, 1, 1]) => {
        const geometry = new PlaneGeometry(width, height);
        const material = new MeshBasicMaterial({ color: new Color(intensity * tint[0], intensity * tint[1], intensity * tint[2]) });
        disposables.push(geometry, material);
        const mesh = new Mesh(geometry, material);
        mesh.position.set(...position);
        mesh.lookAt(0, 0, 0);
        room.add(mesh);
    };
    panel(10, 3, [0, 7, 4], 5);
    panel(3, 8, [-8, 2, 4], 2.4, [0.95, 1, 1.08]);
    panel(3, 8, [8, 1, 3], 1.8, [1.08, 1, 0.95]);
    panel(8, 2, [0, -6, 6], 0.8);
    const target = pmrem.fromScene(room, 0.03);
    disposables.forEach(item => item.dispose());
    pmrem.dispose();
    return target;
}

function currentTheme(doc) {
    const root = doc.documentElement;
    const isLight = root?.classList.contains('light-theme') || doc.body?.classList.contains('light-theme');
    return isLight ? 'light' : 'dark';
}

export class TetrisRenderer3D {
    /**
     * @param {HTMLElement} host - the board wrapper; the canvas is laid over its 2D canvas
     * @param {{ cols: number, rows: number, onContextLost?: () => void }} options
     */
    constructor(host, { cols, rows, onContextLost }) {
        this.host = host;
        this.doc = host.ownerDocument || globalThis.document;
        this.cols = cols;
        this.rows = rows;
        this.onContextLost = onContextLost;
        this.disposed = false;
        this.snapshot = null;
        this.pieceRef = null;
        this.boardDirty = true;
        this.needsRender = true;
        this.frame = null;
        this.lastTime = null;
        this.paused = false;
        this.pointer = { x: 0, y: 0 };
        this.cameraOffset = new Vector3();
        this.shake = 0;
        this.rotation = null;
        this.bounce = null;
        this.clear = null;
        this.over = null;
        this.levelPulse = null;
        this.particles = [];
        this.trails = [];
        this.colorCache = new Map();
        this.dummy = new Object3D();
        this.tmpColor = new Color();
        this.white = new Color('#ffffff');

        this.motionQuery = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') || null;
        this.motion = !this.motionQuery?.matches;
        this.themeName = currentTheme(this.doc);
        this.palette = THEMES[this.themeName];

        const renderer = new WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'low-power' });
        this.renderer = renderer;
        renderer.outputColorSpace = SRGBColorSpace;
        renderer.toneMapping = NeutralToneMapping;
        renderer.toneMappingExposure = this.palette.exposure;
        renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
        this.canvas = renderer.domElement;
        this.canvas.className = 'tetris-3d-canvas';
        this.canvas.setAttribute('aria-hidden', 'true');
        const flat = host.querySelector('canvas');
        if (flat) flat.after(this.canvas);
        else host.prepend(this.canvas);

        this.scene = new Scene();
        this.environment = studioEnvironment(renderer);
        this.scene.environment = this.environment.texture;
        this.scene.environmentIntensity = this.palette.env;
        this.camera = new PerspectiveCamera(VIEW_FOV, 1, 0.5, 400);

        this.buildTextures();
        this.buildLights();
        this.buildWell();
        this.buildBlocks();
        this.applyTheme();
        this.bindEvents();
        this.resize();
        this.loop = this.loop.bind(this);
        this.frame = requestAnimationFrame(this.loop);
    }

    // --- Coordinates ------------------------------------------------------------------------

    worldX(column) {
        return column - (this.cols - 1) / 2;
    }

    worldY(row) {
        return (this.rows - 1) / 2 - row;
    }

    // --- Setup ------------------------------------------------------------------------------

    buildTextures() {
        this.textures = {
            glow: glowTexture(this.doc),
            trail: trailTexture(this.doc)
        };
    }

    buildLights() {
        this.hemi = new HemisphereLight('#f2f6ff', '#30343c', 0.55);
        this.scene.add(this.hemi);
        const key = new DirectionalLight('#ffffff', 2.3);
        key.position.set(5, 9, 12);
        this.scene.add(key);
        this.key = key;
        const rim = new DirectionalLight('#9db6ff', 0.7);
        rim.position.set(-8, -4, 6);
        this.scene.add(rim);
    }

    buildWell() {
        const cols = this.cols;
        const rows = this.rows;
        const halfX = cols / 2 + TUBE;
        const bottom = -rows / 2 - TUBE;
        const front = 0.5 + TUBE;
        this.disposables = [];
        const glow = (color, opacity) => new MeshBasicMaterial({
            map: this.textures.glow, color: new Color(color), transparent: true, opacity,
            blending: AdditiveBlending, depthWrite: false, toneMapped: false
        });
        this.wellMaterials = {
            grid: new MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false }),
            front: new MeshBasicMaterial({ color: new Color('#ffffff'), toneMapped: false }),
            back: new MeshBasicMaterial({ color: new Color('#ffffff'), toneMapped: false }),
            halo: glow('#ffffff', 0.4),
            floor: glow('#ffffff', 0.22),
            danger: glow('#ff3b3b', 0),
            dust: new MeshBasicMaterial({ color: new Color('#ffffff'), transparent: true, opacity: 0.5, depthWrite: false, toneMapped: false })
        };
        // The back of the well: a grid of light.
        const gridGeometry = new PlaneGeometry(cols, rows);
        const grid = new Mesh(gridGeometry, this.wellMaterials.grid);
        grid.position.z = -0.5;
        this.scene.add(grid);
        this.disposables.push(gridGeometry);

        // The edges are tubes of light: open at the top, the front ones brighter.
        const tube = (length, axis) => {
            const size = [TUBE, TUBE, TUBE];
            size[axis] = length;
            const geometry = new BoxGeometry(...size);
            this.disposables.push(geometry);
            return geometry;
        };
        const vertical = tube(rows + TUBE * 2, 1);
        const across = tube(cols + TUBE * 2, 0);
        const deep = tube(1 + TUBE * 2, 2);
        const add = (geometry, material, x, y, z) => {
            const mesh = new Mesh(geometry, material);
            mesh.position.set(x, y, z);
            this.scene.add(mesh);
            return mesh;
        };
        [-1, 1].forEach(side => {
            add(vertical, this.wellMaterials.front, side * halfX, 0, front);
            add(vertical, this.wellMaterials.back, side * halfX, 0, -front);
            add(deep, this.wellMaterials.back, side * halfX, bottom, 0);
        });
        add(across, this.wellMaterials.front, 0, bottom, front);
        add(across, this.wellMaterials.back, 0, bottom, -front);

        // Soft halos around the front tubes and a pool of light on the well's floor.
        const haloGeometry = new PlaneGeometry(rows + 1.2, 0.9);
        const floorHaloGeometry = new PlaneGeometry(cols + 1.2, 0.9);
        this.disposables.push(haloGeometry, floorHaloGeometry);
        [-1, 1].forEach(side => {
            const halo = add(haloGeometry, this.wellMaterials.halo, side * halfX, 0, front);
            halo.rotation.z = Math.PI / 2;
            halo.renderOrder = 1;
        });
        add(floorHaloGeometry, this.wellMaterials.halo, 0, bottom, front).renderOrder = 1;
        const floor = add(floorHaloGeometry, this.wellMaterials.floor, 0, bottom - 0.02, 0);
        floor.rotation.x = -Math.PI / 2;
        floor.scale.y = 1.6;
        floor.renderOrder = 1;
        this.railColor = new Color('#7aa2ff');

        const dangerGeometry = new PlaneGeometry(cols * 1.25, 7);
        const danger = add(dangerGeometry, this.wellMaterials.danger, 0, rows / 2 - 1.2, -0.48);
        danger.renderOrder = 1;
        this.disposables.push(dangerGeometry);

        // Dust drifting slowly upwards far behind the well.
        this.dustGeometry = new BoxGeometry(0.06, 0.06, 0.06);
        this.dust = new InstancedMesh(this.dustGeometry, this.wellMaterials.dust, DUST);
        this.dust.frustumCulled = false;
        this.dustMotes = Array.from({ length: DUST }, () => ({
            x: (Math.random() - 0.5) * 34,
            y: (Math.random() - 0.5) * 40,
            z: -3 - Math.random() * 16,
            speed: 0.15 + Math.random() * 0.35,
            size: 0.5 + Math.random() * 1.2
        }));
        this.scene.add(this.dust);
        this.stepDust(0);
    }

    stepDust(dt) {
        const dummy = this.dummy;
        this.dustMotes.forEach((mote, index) => {
            mote.y += mote.speed * dt;
            if (mote.y > 20) mote.y -= 40;
            dummy.position.set(mote.x, mote.y, mote.z);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.setScalar(mote.size);
            dummy.updateMatrix();
            this.dust.setMatrixAt(index, dummy.matrix);
        });
        this.dust.instanceMatrix.needsUpdate = true;
    }

    /** Blocks glow from inside: their instance colour is added to the emissive light. */
    makeGlowing(material) {
        material.onBeforeCompile = shader => {
            shader.uniforms.uTetrisGlow = this.glowUniform;
            shader.fragmentShader = shader.fragmentShader
                .replace('#include <common>', '#include <common>\nuniform float uTetrisGlow;')
                .replace('#include <emissivemap_fragment>', [
                    '#include <emissivemap_fragment>',
                    '#if defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )',
                    'totalEmissiveRadiance += vColor.rgb * uTetrisGlow;',
                    '#endif'
                ].join('\n'));
        };
        material.customProgramCacheKey = () => 'tetris-glow';
        return material;
    }

    buildBlocks() {
        const capacity = this.cols * this.rows;
        this.blockGeometry = roundedBox(BLOCK, BLOCK, BLOCK, 0.16, 0.1);
        this.glowUniform = { value: THEMES[this.themeName].glow };
        this.blockMaterial = this.makeGlowing(new MeshPhysicalMaterial({
            color: new Color('#ffffff'), roughness: 0.22, metalness: 0.02, clearcoat: 1, clearcoatRoughness: 0.08
        }));
        this.board = new InstancedMesh(this.blockGeometry, this.blockMaterial, capacity);
        this.board.frustumCulled = false;
        // Instance colours must exist before the first compile.
        for (let i = 0; i < capacity; i++) this.board.setColorAt(i, this.white);
        this.board.count = 0;
        this.scene.add(this.board);

        this.piece = new Group();
        this.pieceMaterial = new MeshPhysicalMaterial({
            color: new Color('#ffffff'), roughness: 0.26, metalness: 0.02, clearcoat: 1, clearcoatRoughness: 0.08,
            emissive: new Color('#000000')
        });
        this.pieceMeshes = Array.from({ length: 4 }, () => {
            const mesh = new Mesh(this.blockGeometry, this.pieceMaterial);
            this.piece.add(mesh);
            return mesh;
        });
        this.piece.visible = false;
        this.scene.add(this.piece);
        this.pieceDisplay = new Vector3();

        this.ghost = new Group();
        this.ghostFill = new MeshBasicMaterial({ color: new Color('#ffffff'), transparent: true, opacity: 0.14, depthWrite: false });
        this.ghostLine = new LineBasicMaterial({ color: new Color('#ffffff'), transparent: true, opacity: 0.75 });
        this.ghostBox = new BoxGeometry(BLOCK * 0.96, BLOCK * 0.96, BLOCK * 0.96);
        this.ghostEdges = new EdgesGeometry(this.ghostBox);
        this.ghostCells = Array.from({ length: 4 }, () => {
            const cell = new Group();
            const fill = new Mesh(this.ghostBox, this.ghostFill);
            fill.renderOrder = 2;
            cell.add(fill, new LineSegments(this.ghostEdges, this.ghostLine));
            this.ghost.add(cell);
            return cell;
        });
        this.ghost.visible = false;
        this.scene.add(this.ghost);

        this.particleMaterial = this.makeGlowing(new MeshPhysicalMaterial({
            color: new Color('#ffffff'), roughness: 0.3, clearcoat: 1, emissive: new Color('#ffffff'), emissiveIntensity: 0
        }));
        this.particleMesh = new InstancedMesh(this.blockGeometry, this.particleMaterial, PARTICLES);
        for (let i = 0; i < PARTICLES; i++) this.particleMesh.setColorAt(i, this.white);
        this.particleMesh.count = 0;
        this.particleMesh.frustumCulled = false;
        this.scene.add(this.particleMesh);

        this.flashGeometry = new PlaneGeometry(1, 1);
        this.flashes = Array.from({ length: 4 }, () => {
            const material = new MeshBasicMaterial({
                map: this.textures.glow, color: new Color('#ffffff'), transparent: true, opacity: 0,
                blending: AdditiveBlending, depthWrite: false, toneMapped: false
            });
            const mesh = new Mesh(this.flashGeometry, material);
            mesh.renderOrder = 5;
            mesh.visible = false;
            this.scene.add(mesh);
            return { mesh, start: null };
        });
        this.trailMeshes = Array.from({ length: 4 }, () => {
            const material = new MeshBasicMaterial({
                map: this.textures.trail, color: new Color('#ffffff'), transparent: true, opacity: 0,
                blending: AdditiveBlending, depthWrite: false, toneMapped: false
            });
            const mesh = new Mesh(this.flashGeometry, material);
            mesh.renderOrder = 4;
            mesh.visible = false;
            this.scene.add(mesh);
            return mesh;
        });
    }

    applyTheme() {
        this.palette = THEMES[this.themeName];
        this.renderer.toneMappingExposure = this.palette.exposure;
        this.scene.environmentIntensity = this.palette.env;
        this.textures.grid?.dispose();
        this.textures.backdrop?.dispose();
        this.textures.grid = gridTexture(this.doc, this.cols, this.rows, this.palette);
        this.textures.backdrop = backdropTexture(this.doc, this.palette);
        const grid = this.wellMaterials.grid;
        grid.map = this.textures.grid;
        grid.blending = this.palette.gridAdditive ? AdditiveBlending : NormalBlending;
        grid.needsUpdate = true;
        const dust = this.wellMaterials.dust;
        dust.color.set(this.palette.dust);
        dust.opacity = this.palette.dustOpacity;
        dust.blending = this.palette.gridAdditive ? AdditiveBlending : NormalBlending;
        dust.needsUpdate = true;
        // Additive halos vanish on a light backdrop; there they are drawn normally.
        [this.wellMaterials.halo, this.wellMaterials.floor].forEach(material => {
            material.blending = this.palette.gridAdditive ? AdditiveBlending : NormalBlending;
            material.needsUpdate = true;
        });
        this.glowUniform.value = this.palette.glow;
        this.scene.background = this.textures.backdrop;
        this.hemi.intensity = this.themeName === 'light' ? 0.9 : 0.55;
        this.boardDirty = true;
        this.requestRender();
    }

    bindEvents() {
        this.handlers = {
            move: event => {
                const rect = this.host.getBoundingClientRect();
                if (!rect.width || !rect.height) return;
                this.pointer.x = clamp01((event.clientX - rect.left) / rect.width) * 2 - 1;
                this.pointer.y = clamp01((event.clientY - rect.top) / rect.height) * 2 - 1;
                this.requestRender();
            },
            leave: () => {
                this.pointer.x = 0;
                this.pointer.y = 0;
                this.requestRender();
            },
            lost: event => {
                event.preventDefault();
                console.warn('[Tetris] WebGL context lost; the board goes flat');
                this.onContextLost?.();
            },
            motion: () => {
                this.motion = !this.motionQuery.matches;
                this.requestRender();
            }
        };
        this.host.addEventListener('pointermove', this.handlers.move);
        this.host.addEventListener('pointerleave', this.handlers.leave);
        this.canvas.addEventListener('webglcontextlost', this.handlers.lost);
        this.motionQuery?.addEventListener?.('change', this.handlers.motion);
        this.resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.resize()) : null;
        this.resizeObserver?.observe(this.host);
        this.themeObserver = typeof MutationObserver === 'function'
            ? new MutationObserver(() => {
                const name = currentTheme(this.doc);
                if (name === this.themeName) return;
                this.themeName = name;
                this.applyTheme();
            })
            : null;
        [this.doc.documentElement, this.doc.body].filter(Boolean)
            .forEach(element => this.themeObserver?.observe(element, { attributes: true, attributeFilter: ['class'] }));
    }

    resize() {
        const width = this.host.clientWidth || 1;
        const height = this.host.clientHeight || 1;
        this.renderer.setSize(width, height, false);
        this.camera.aspect = width / height;
        this.viewport = { width, height };
        this.fitCamera();
        this.placeCamera(0);
        this.requestRender();
    }

    /** Frames the resting side view so the whole well fills the frame, centred. */
    fitCamera() {
        const halfWidth = this.cols / 2 + 0.35;
        const bottom = -this.rows / 2 - 0.4;
        const top = this.rows / 2 + 0.3;
        const corners = [];
        [-1, 1].forEach(sx => [bottom, top].forEach(y => [-0.6, 0.6].forEach(z => {
            corners.push(new Vector3(sx * halfWidth, y, z));
        })));
        this.cameraTarget = new Vector3(0, -0.25, 0);
        const { width, height } = this.viewport;
        this.distance = fitCameraToPoints(this.camera, {
            target: this.cameraTarget,
            direction: viewDirection(VIEW_AZIMUTH, VIEW_ELEVATION),
            points: corners,
            width,
            height,
            fillX: 1.84,
            fillY: 1.88
        }).distance;
    }

    // --- Game events ------------------------------------------------------------------------

    update(snapshot) {
        this.snapshot = snapshot;
        if (snapshot.piece !== this.pieceRef) {
            // A new piece (spawn or hold) appears where it is; only moves glide.
            this.pieceRef = snapshot.piece;
            this.rotation = null;
            if (snapshot.piece) this.pieceDisplay.copy(this.pieceTarget(snapshot));
        }
        if (snapshot.piece) this.railColor.set(snapshot.piece.color);
        // The grid is mutated in place, so every snapshot redraws the stack.
        this.boardDirty = true;
        this.requestRender();
    }

    setPaused(paused) {
        this.paused = paused;
        this.requestRender();
    }

    onRotate(direction) {
        if (!this.motion) return;
        this.rotation = { from: direction > 0 ? Math.PI / 2 : -Math.PI / 2, start: null };
    }

    /** A piece settled: its blocks squash and bounce; a hard drop leaves a streak and shakes the well. */
    onLock({ cells, color, hardDropFrom, landedY }) {
        const now = performance.now();
        this.bounce = { cells: new Set(cells.map(({ x, y }) => `${y},${x}`)), start: now };
        if (!this.motion) return;
        const distance = hardDropFrom === null ? 0 : landedY - hardDropFrom;
        if (distance > 0) {
            this.shake = Math.min(0.32, 0.06 + distance * 0.016);
            const columns = new Map();
            cells.forEach(({ x, y }) => {
                const entry = columns.get(x) || { top: y, bottom: y };
                entry.top = Math.min(entry.top, y);
                entry.bottom = Math.max(entry.bottom, y);
                columns.set(x, entry);
            });
            [...columns.entries()].slice(0, this.trailMeshes.length).forEach(([x, span], index) => {
                const mesh = this.trailMeshes[index];
                const top = this.worldY(span.top - distance) + 0.5;
                const bottom = this.worldY(span.bottom) - 0.45;
                mesh.position.set(this.worldX(x), (top + bottom) / 2, 0.05);
                mesh.scale.set(BLOCK * 0.92, top - bottom, 1);
                mesh.material.color.set(color);
                mesh.visible = true;
                this.trails.push({ mesh, start: now });
            });
        }
        // Dust puffs from the blocks that touched down.
        const lowest = new Map();
        cells.forEach(({ x, y }) => lowest.set(x, Math.max(lowest.get(x) ?? -1, y)));
        lowest.forEach((y, x) => {
            for (let k = 0; k < 3; k++) {
                const side = k === 0 ? -1 : k === 1 ? 1 : (Math.random() < 0.5 ? -1 : 1);
                this.spawnParticle({
                    x: this.worldX(x) + side * 0.35,
                    y: this.worldY(y) - 0.42,
                    z: 0.2 + Math.random() * 0.3,
                    vx: side * (0.8 + Math.random() * 1.4),
                    vy: 0.6 + Math.random() * 1.2,
                    vz: 0.4 + Math.random() * 0.8,
                    size: 0.09 + Math.random() * 0.06,
                    color,
                    life: 420 + Math.random() * 200,
                    gravity: 6
                });
            }
        });
    }

    /**
     * Full rows burst into pieces and the rows above fall into place. Called
     * before the game removes the rows, with their colours.
     */
    onLinesCleared(rows, colors) {
        const now = performance.now();
        const cleared = new Set(rows);
        const kept = [];
        for (let r = 0; r < this.rows; r++) if (!cleared.has(r)) kept.push(r);
        const fall = new Array(this.rows).fill(0);
        kept.forEach((oldRow, index) => { fall[rows.length + index] = rows.length + index - oldRow; });
        this.clear = { start: now, fall, count: rows.length };
        if (this.bounce) {
            const remapped = new Set();
            this.bounce.cells.forEach(key => {
                const [r, c] = key.split(',').map(Number);
                const index = kept.indexOf(r);
                if (index >= 0) remapped.add(`${rows.length + index},${c}`);
            });
            this.bounce.cells = remapped;
        }
        rows.forEach((row, index) => {
            const flash = this.flashes[index % this.flashes.length];
            flash.mesh.position.set(0, this.worldY(row), 0.75);
            flash.mesh.visible = true;
            flash.start = now;
            flash.mesh.material.color.set(rows.length >= 4 ? '#ffe7a3' : '#ffffff');
            colors[index].forEach((color, column) => {
                if (!color) return;
                const x = this.worldX(column);
                const spread = this.motion ? 1 : 0;
                this.spawnParticle({
                    x, y: this.worldY(row), z: 0,
                    vx: (x * 0.55 + (Math.random() - 0.5) * 2.4) * spread,
                    vy: (1.2 + Math.random() * 2.6) * spread,
                    vz: (2.5 + Math.random() * 3) * spread,
                    size: BLOCK,
                    shrink: true,
                    color,
                    flash: true,
                    delay: this.motion ? Math.abs(column - (this.cols - 1) / 2) * 12 : 0,
                    life: this.motion ? 700 + Math.random() * 250 : 260,
                    gravity: 9
                });
                if (this.motion) {
                    for (let k = 0; k < 2; k++) {
                        this.spawnParticle({
                            x: x + (Math.random() - 0.5) * 0.6, y: this.worldY(row) + (Math.random() - 0.5) * 0.6, z: 0.3,
                            vx: (Math.random() - 0.5) * 5, vy: Math.random() * 4, vz: 1 + Math.random() * 3,
                            size: 0.1 + Math.random() * 0.1, color: '#ffffff', flash: true, life: 500 + Math.random() * 300, gravity: 7
                        });
                    }
                }
            });
        });
        this.particleFlashAt = now;
        if (this.motion) this.shake = Math.max(this.shake, rows.length >= 4 ? 0.45 : 0.12 + rows.length * 0.04);
        this.boardDirty = true;
        this.requestRender();
    }

    onLevelUp() {
        this.levelPulse = { start: performance.now() };
        this.requestRender();
    }

    onGameOver() {
        this.over = { start: performance.now() };
        if (this.motion) this.shake = Math.max(this.shake, 0.2);
        this.boardDirty = true;
        this.requestRender();
    }

    spawnParticle({ x, y, z, vx = 0, vy = 0, vz = 0, size, color, life, gravity = 8, delay = 0, flash = false, shrink = false }) {
        if (this.particles.length >= PARTICLES) this.particles.shift();
        this.particles.push({
            x, y, z, vx, vy, vz, size, life, gravity, delay, flash, shrink,
            age: 0,
            color: new Color(color),
            spin: new Vector3((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10),
            rot: new Vector3()
        });
    }

    // --- Frame ------------------------------------------------------------------------------

    requestRender() {
        this.needsRender = true;
    }

    pieceTarget(snapshot) {
        const n = snapshot.piece.shape.length;
        const centre = (n - 1) / 2;
        return new Vector3(this.worldX(snapshot.x + centre), this.worldY(snapshot.y + centre), 0);
    }

    loop(now) {
        if (this.disposed) return;
        this.frame = requestAnimationFrame(this.loop);
        const dt = this.lastTime === null ? 0 : Math.min(0.05, (now - this.lastTime) / 1000);
        this.lastTime = now;
        const animating = this.step(now, dt);
        if (!animating && !this.needsRender) return;
        this.needsRender = false;
        this.renderer.render(this.scene, this.camera);
    }

    /** Advances every animation; true while anything still moves. */
    step(now, dt) {
        let busy = false;
        busy = this.stepPiece(now, dt) || busy;
        busy = this.stepBoard(now) || busy;
        busy = this.stepParticles(dt) || busy;
        busy = this.stepFlashes(now) || busy;
        busy = this.stepWell(now, dt) || busy;
        busy = this.placeCamera(dt) || busy;
        return busy;
    }

    stepPiece(now, dt) {
        const snapshot = this.snapshot;
        const piece = snapshot?.piece;
        this.piece.visible = Boolean(piece);
        this.ghost.visible = Boolean(piece);
        if (!piece) return false;
        let busy = false;
        const target = this.pieceTarget(snapshot);
        const rate = this.motion ? 1 - Math.exp(-dt / PIECE_LERP_S) : 1;
        this.pieceDisplay.lerp(target, rate);
        if (this.pieceDisplay.distanceToSquared(target) < 1e-5) this.pieceDisplay.copy(target);
        else busy = true;
        this.piece.position.copy(this.pieceDisplay);
        this.piece.position.z = 0.04;
        let angle = 0;
        if (this.rotation) {
            if (this.rotation.start === null) this.rotation.start = now;
            const t = clamp01((now - this.rotation.start) / ROTATE_MS);
            angle = this.rotation.from * (1 - easeOutBack(t));
            if (t >= 1) this.rotation = null;
            else busy = true;
        }
        this.piece.rotation.z = angle;

        const color = this.colorFor(piece.color);
        this.pieceMaterial.color.copy(color);
        this.pieceMaterial.emissive.copy(color).multiplyScalar(this.palette.glow + 0.14);
        this.ghostFill.color.copy(color);
        this.ghostLine.color.copy(color);
        const n = piece.shape.length;
        const centre = (n - 1) / 2;
        let index = 0;
        for (let r = 0; r < n; r++) {
            for (let c = 0; c < n; c++) {
                if (!piece.shape[r][c] || index >= 4) continue;
                this.pieceMeshes[index].position.set(c - centre, centre - r, 0);
                this.ghostCells[index].position.set(this.worldX(snapshot.x + c), this.worldY(snapshot.ghostY + r), 0);
                index++;
            }
        }
        this.pieceMeshes.forEach((mesh, i) => { mesh.visible = i < index; });
        this.ghostCells.forEach((cell, i) => { cell.visible = i < index; });
        // The ghost follows the piece's glide sideways and hides under the piece.
        this.ghost.position.x = this.pieceDisplay.x - target.x;
        this.ghost.visible = snapshot.ghostY !== snapshot.y;
        const pulse = this.motion ? 0.5 + 0.5 * Math.sin(now / 260) : 0.5;
        this.ghostFill.opacity = 0.1 + pulse * 0.08;
        this.ghostLine.opacity = 0.5 + pulse * 0.3;
        return busy || (this.motion && !this.paused);
    }

    colorFor(hex) {
        let color = this.colorCache.get(hex);
        if (!color) {
            color = new Color(hex);
            this.colorCache.set(hex, color);
        }
        return color;
    }

    stepBoard(now) {
        const snapshot = this.snapshot;
        if (!snapshot) return false;
        let busy = false;
        const clear = this.clear;
        let fallProgress = 1;
        if (clear) {
            const t = clamp01((now - clear.start - CLEAR_FLASH_MS) / CLEAR_FALL_MS);
            fallProgress = this.motion ? easeInOutCubic(t) : 1;
            if (t >= 1 || !this.motion) this.clear = null;
            else busy = true;
        }
        let bounceT = 1;
        if (this.bounce) {
            bounceT = clamp01((now - this.bounce.start) / BOUNCE_MS);
            if (bounceT >= 1 || !this.motion) this.bounce = null;
            else busy = true;
        }
        let overT = null;
        if (this.over) {
            overT = (now - this.over.start) / 1000;
            if (overT < 1.6) busy = true;
        }
        if (!this.boardDirty && !busy) return false;
        this.boardDirty = false;

        const dead = this.colorFor(this.palette.dead);
        const dummy = this.dummy;
        let count = 0;
        for (let r = 0; r < this.rows; r++) {
            const fall = clear ? clear.fall[r] * (1 - fallProgress) : 0;
            for (let c = 0; c < this.cols; c++) {
                const hex = snapshot.grid[r][c];
                if (!hex) continue;
                let sx = 1;
                let sy = 1;
                let y = this.worldY(r) + fall;
                if (this.bounce?.cells.has(`${r},${c}`)) {
                    const squash = Math.sin(Math.PI * bounceT) * (1 - bounceT);
                    sy = 1 - 0.32 * squash;
                    sx = 1 + 0.14 * squash;
                    y -= (1 - sy) * BLOCK / 2;
                }
                let z = 0;
                this.tmpColor.copy(this.colorFor(hex));
                if (overT !== null) {
                    // The stack goes grey from the top down, row by row.
                    const local = clamp01((overT - r * 0.03) / 0.35);
                    this.tmpColor.lerp(dead, easeOutCubic(local));
                    z = -0.12 * easeOutCubic(local);
                }
                dummy.position.set(this.worldX(c), y, z);
                dummy.rotation.set(0, 0, 0);
                dummy.scale.set(sx, sy, 1);
                dummy.updateMatrix();
                this.board.setMatrixAt(count, dummy.matrix);
                this.board.setColorAt(count, this.tmpColor);
                count++;
            }
        }
        this.board.count = count;
        this.board.instanceMatrix.needsUpdate = true;
        if (this.board.instanceColor) this.board.instanceColor.needsUpdate = true;
        return busy;
    }

    stepParticles(dt) {
        const mesh = this.particleMesh;
        const ms = dt * 1000;
        const dummy = this.dummy;
        let count = 0;
        this.particles = this.particles.filter(particle => {
            particle.age += ms;
            if (particle.age < particle.delay) {
                this.writeParticle(particle, 0, count++);
                return true;
            }
            const local = particle.age - particle.delay;
            if (local >= particle.life) return false;
            const seconds = dt;
            particle.vy -= particle.gravity * seconds;
            particle.x += particle.vx * seconds;
            particle.y += particle.vy * seconds;
            particle.z += particle.vz * seconds;
            particle.rot.addScaledVector(particle.spin, seconds);
            this.writeParticle(particle, local / particle.life, count++);
            return true;
        });
        mesh.count = count;
        if (count) {
            mesh.instanceMatrix.needsUpdate = true;
            if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        }
        dummy.rotation.set(0, 0, 0);
        const sinceFlash = this.particleFlashAt ? performance.now() - this.particleFlashAt : Infinity;
        this.particleMaterial.emissiveIntensity = sinceFlash < 400 ? 0.9 * (1 - sinceFlash / 400) : 0;
        return count > 0;
    }

    writeParticle(particle, t, index) {
        const dummy = this.dummy;
        const delayed = particle.age < particle.delay;
        const flashT = particle.flash ? clamp01(particle.age / 120) : 1;
        const scale = particle.shrink ? particle.size * (1 - easeOutCubic(t)) * (delayed ? 1 : 1 + 0.1 * (1 - flashT))
            : particle.size * (1 - t);
        dummy.position.set(particle.x, particle.y, particle.z);
        dummy.rotation.set(particle.rot.x, particle.rot.y, particle.rot.z);
        dummy.scale.setScalar(Math.max(0.0001, scale));
        dummy.updateMatrix();
        this.particleMesh.setMatrixAt(index, dummy.matrix);
        this.tmpColor.copy(particle.color);
        if (particle.flash) this.tmpColor.lerp(this.white, (1 - flashT) * 0.85 + (delayed ? 0.15 : 0));
        this.particleMesh.setColorAt(index, this.tmpColor);
    }

    stepFlashes(now) {
        let busy = false;
        this.flashes.forEach(flash => {
            if (flash.start === null) return;
            const t = clamp01((now - flash.start) / 420);
            flash.mesh.scale.set((this.cols + 1.5) * (0.3 + easeOutCubic(t) * 0.95), 1.6 - t * 0.9, 1);
            flash.mesh.material.opacity = (1 - t) ** 1.4 * 1.2;
            if (t >= 1) {
                flash.start = null;
                flash.mesh.visible = false;
            } else {
                busy = true;
            }
        });
        this.trails = this.trails.filter(({ mesh, start }) => {
            const t = clamp01((now - start) / TRAIL_MS);
            mesh.material.opacity = 0.55 * (1 - t);
            if (t >= 1) {
                mesh.visible = false;
                return false;
            }
            busy = true;
            return true;
        });
        return busy;
    }

    stepWell(now, dt) {
        let busy = false;
        // Rails take the piece's colour; a level-up makes them flare.
        let boost = 1;
        if (this.levelPulse) {
            const t = clamp01((now - this.levelPulse.start) / 900);
            boost = 1 + 1.6 * Math.sin(Math.PI * t);
            if (t >= 1) this.levelPulse = null;
            else busy = true;
        }
        // The top of the well glows red, and the rails with it, while the stack is close to it.
        let top = this.rows;
        const grid = this.snapshot?.grid;
        if (grid) {
            for (let r = 0; r < this.rows; r++) {
                if (grid[r].some(Boolean)) {
                    top = r;
                    break;
                }
            }
        }
        const danger = this.over ? 0 : clamp01((5 - top) / 4);
        const pulse = this.motion ? 0.7 + 0.3 * Math.sin(now / 220) : 1;
        const target = this.tmpColor.copy(this.railColor).multiplyScalar((this.themeName === 'light' ? 0.95 : 0.75) * boost);
        if (danger > 0) target.lerp(this.colorFor('#ff3b3b'), danger * pulse);
        if (this.over) target.copy(this.colorFor(this.palette.dead));
        const rate = 1 - Math.exp(-dt / 0.15);
        target.multiplyScalar(this.palette.tube / 0.85);
        const materials = this.wellMaterials;
        const front = materials.front.color;
        if (Math.abs(front.r - target.r) + Math.abs(front.g - target.g) + Math.abs(front.b - target.b) > 0.003) busy = true;
        front.lerp(target, rate);
        materials.back.color.copy(materials.front.color).multiplyScalar(0.45);
        materials.halo.color.copy(materials.front.color);
        materials.floor.color.copy(materials.front.color);
        if (this.motion && !this.paused) this.stepDust(dt);
        const opacity = danger * 0.55 * pulse;
        const material = this.wellMaterials.danger;
        if (Math.abs(material.opacity - opacity) > 0.002) busy = true;
        material.opacity += (opacity - material.opacity) * rate;
        return busy || danger > 0;
    }

    /** Sways the front view with the pointer and shakes it after impacts. */
    placeCamera(dt) {
        const lean = this.motion && !this.paused;
        // cameraOffset holds the turn in radians: x around the well, y up and down.
        const targetX = lean ? this.pointer.x * LEAN_AZIMUTH : 0;
        const targetY = lean ? -this.pointer.y * LEAN_ELEVATION : 0;
        const rate = dt ? 1 - Math.exp(-dt / 0.35) : 1;
        this.cameraOffset.x += (targetX - this.cameraOffset.x) * rate;
        this.cameraOffset.y += (targetY - this.cameraOffset.y) * rate;
        const pull = this.over ? Math.min(1, (performance.now() - this.over.start) / 1200) : 0;
        let shakeX = 0;
        let shakeY = 0;
        if (this.shake > 0.001 && this.motion) {
            const time = performance.now() / 1000;
            shakeX = Math.sin(time * 71) * this.shake * 0.35;
            shakeY = Math.sin(time * 53 + 1.3) * this.shake;
            this.shake *= Math.exp(-(dt || 0.016) / 0.09);
        } else {
            this.shake = 0;
        }
        const target = this.cameraTarget || new Vector3(0, -0.25, 0);
        const distance = (this.distance || 50) * (1 + 0.06 * easeOutCubic(pull));
        const direction = viewDirection(VIEW_AZIMUTH + this.cameraOffset.x, VIEW_ELEVATION + this.cameraOffset.y);
        this.camera.position.copy(target).addScaledVector(direction, distance);
        this.camera.position.x += shakeX;
        this.camera.position.y += shakeY;
        this.camera.lookAt(target.x + shakeX * 0.5, target.y + shakeY * 0.5, target.z);
        const moving = Math.abs(targetX - this.cameraOffset.x) > 0.0005 || Math.abs(targetY - this.cameraOffset.y) > 0.0005;
        return moving || this.shake > 0 || (this.over && pull < 1);
    }

    // --- Teardown ---------------------------------------------------------------------------

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        if (this.frame !== null) cancelAnimationFrame(this.frame);
        this.host.removeEventListener('pointermove', this.handlers.move);
        this.host.removeEventListener('pointerleave', this.handlers.leave);
        this.canvas.removeEventListener('webglcontextlost', this.handlers.lost);
        this.motionQuery?.removeEventListener?.('change', this.handlers.motion);
        this.resizeObserver?.disconnect();
        this.themeObserver?.disconnect();
        [...this.disposables, this.blockGeometry, this.ghostBox, this.ghostEdges, this.flashGeometry, this.dustGeometry]
            .forEach(geometry => geometry.dispose());
        [
            ...Object.values(this.wellMaterials), this.blockMaterial, this.pieceMaterial, this.ghostFill, this.ghostLine,
            this.particleMaterial, ...this.flashes.map(flash => flash.mesh.material), ...this.trailMeshes.map(mesh => mesh.material)
        ].forEach(material => material.dispose());
        this.board.dispose();
        this.particleMesh.dispose();
        this.dust.dispose();
        Object.values(this.textures).forEach(texture => texture?.dispose());
        this.environment.dispose();
        this.renderer.dispose();
        this.renderer.forceContextLoss?.();
        this.canvas.remove();
    }
}
