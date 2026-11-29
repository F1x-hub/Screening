import {
    AdditiveBlending,
    BoxGeometry,
    CanvasTexture,
    Color,
    CylinderGeometry,
    DirectionalLight,
    ExtrudeGeometry,
    Fog,
    Group,
    HemisphereLight,
    InstancedMesh,
    Mesh,
    MeshBasicMaterial,
    MeshPhysicalMaterial,
    MeshStandardMaterial,
    NeutralToneMapping,
    Object3D,
    PCFShadowMap,
    PerspectiveCamera,
    PlaneGeometry,
    PMREMGenerator,
    PointLight,
    RingGeometry,
    Scene,
    Shape,
    SphereGeometry,
    SRGBColorSpace,
    Vector3,
    WebGLRenderer
} from '../../../libs/three.games.min.js';
import { fitCameraToPoints } from './cameraFit.js';

const GRID = 20;
const HALF = GRID / 2 - 0.5;
const MAX_SEGMENTS = GRID * GRID + 4;
const PARTICLES = 160;
const SEGMENT_SIZE = 0.84;
// Snake is seen from high above, almost like a map: the arrow keys match the
// screen's directions and the whole platform reads at a glance. A long lens keeps
// the far edge nearly as large as the near one.
const CAMERA_PITCH = (74 * Math.PI) / 180;
const CAMERA_FOV = 22;

const COLORS = {
    head: '#7cf5a6',
    bodyNear: '#43e08a',
    bodyFar: '#159a4f',
    stripe: '#0a6b37',
    dead: '#5b6170',
    gold: '#ffcc33',
    apple: '#e5322d'
};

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

/** A unit cube with soft rounded edges, centred on the origin. */
function roundedCube(bevel = 0.17) {
    const geometry = new ExtrudeGeometry(roundedRectShape(1 - bevel * 2, 0.12), {
        depth: 1 - bevel * 2,
        bevelEnabled: true,
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelSegments: 4,
        curveSegments: 5
    });
    geometry.center();
    return geometry;
}

function makeCanvas(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
}

function radialTexture(stops) {
    const canvas = makeCanvas(128, 128);
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    stops.forEach(([offset, color]) => gradient.addColorStop(offset, color));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}

function textTexture(text, color) {
    const canvas = makeCanvas(256, 128);
    const ctx = canvas.getContext('2d');
    ctx.font = '800 84px Outfit, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 12;
    ctx.strokeStyle = 'rgba(6, 9, 14, 0.85)';
    ctx.strokeText(text, 128, 66);
    ctx.fillStyle = color;
    ctx.fillText(text, 128, 66);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}

const cellX = x => x - HALF;
const cellZ = y => y - HALF;
const lerp = (a, b, k) => a + (b - a) * k;
const clamp01 = value => Math.min(1, Math.max(0, value));
const easeOutBack = (k) => {
    const c = 1.9;
    return 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2;
};
function angleDelta(from, to) {
    let delta = (to - from) % (Math.PI * 2);
    if (delta > Math.PI) delta -= Math.PI * 2;
    if (delta < -Math.PI) delta += Math.PI * 2;
    return delta;
}

/**
 * three.js view of the Snake board: a tilted camera over a bevelled board, a snake of
 * rounded cubes sliding smoothly between ticks, glowing food, bursts when it eats and a
 * collapse when the round ends. It reads the game every frame and never changes it.
 */
export class SnakeRenderer3D {
    constructor(host, { game, onContextLost }) {
        this.host = host;
        this.game = game;
        this.onContextLost = onContextLost;
        this.disposed = false;
        this.lastFrame = 0;
        this.time = 0;
        this.reducedMotion = Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
        this.disposables = [];

        this.renderer = new WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'low-power' });
        this.renderer.outputColorSpace = SRGBColorSpace;
        this.renderer.toneMapping = NeutralToneMapping;
        this.renderer.toneMappingExposure = 1.3;
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = PCFShadowMap;
        this.renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
        const boardColor = this.boardColor = getComputedStyle(host).getPropertyValue('--games-board').trim() || '#090b10';
        this.renderer.setClearColor(boardColor, 1);
        this.canvas = this.renderer.domElement;
        this.canvas.className = 'snake-3d-canvas';
        this.canvas.setAttribute('aria-hidden', 'true');
        this.handleContextLost = (event) => {
            event.preventDefault();
            this.onContextLost?.();
        };
        this.canvas.addEventListener('webglcontextlost', this.handleContextLost);
        host.insertBefore(this.canvas, host.firstChild);

        this.scene = new Scene();
        this.scene.fog = new Fog(boardColor, 34, 62);
        this.camera = new PerspectiveCamera(CAMERA_FOV, 1, 0.5, 120);
        this.cameraTarget = new Vector3(0, 0, 0.4);
        this.lookAt = this.cameraTarget.clone();

        this.dummy = new Object3D();
        this.colorTmp = new Color();
        this.time = 0;
        this.buildEnvironment();
        this.buildLights();
        this.buildBoard();
        this.buildSnake();
        this.buildFood();
        this.buildEffects();

        this.headYaw = Math.atan2(game.dir.x, game.dir.y);
        this.shownFood = { ...game.food, bornAt: -1 };
        this.pendingMeal = null;
        this.meals = [];
        this.death = null;
        this.shake = 0;

        this.resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.resize()) : null;
        this.resizeObserver?.observe(host);
        this.resize();
    }

    track(...items) {
        this.disposables.push(...items);
        return items[0];
    }

    // --- Scene -------------------------------------------------------------------

    /** Soft studio reflections: a few glowing panels baked into an environment map. */
    buildEnvironment() {
        const pmrem = new PMREMGenerator(this.renderer);
        const studio = new Scene();
        studio.background = new Color('#05070b');
        const panel = new BoxGeometry(1, 1, 1);
        const addPanel = (color, intensity, position, scale) => {
            const material = new MeshBasicMaterial({ color: new Color(color).multiplyScalar(intensity) });
            const mesh = new Mesh(panel, material);
            mesh.position.set(...position);
            mesh.scale.set(...scale);
            studio.add(mesh);
            return material;
        };
        const materials = [
            addPanel('#ffffff', 3.2, [0, 9, 2], [14, 0.2, 8]),
            addPanel('#b7f7cf', 1.3, [-10, 3, 0], [0.2, 5, 16]),
            addPanel('#9cc0ff', 1.1, [10, 2.5, -4], [0.2, 4, 12]),
            addPanel('#ffffff', 0.9, [0, 2, -12], [18, 3, 0.2])
        ];
        this.envTarget = pmrem.fromScene(studio, 0.035);
        this.scene.environment = this.envTarget.texture;
        this.scene.environmentIntensity = 0.55;
        panel.dispose();
        materials.forEach(material => material.dispose());
        pmrem.dispose();
    }

    buildLights() {
        this.scene.add(new HemisphereLight('#d8e8ff', '#0e131c', 0.55));
        const key = new DirectionalLight('#fff6e8', 3.6);
        key.position.set(-11, 13, 7);
        key.castShadow = true;
        key.shadow.mapSize.set(1024, 1024);
        Object.assign(key.shadow.camera, { left: -13, right: 13, top: 13, bottom: -13, near: 1, far: 50 });
        key.shadow.camera.updateProjectionMatrix();
        key.shadow.bias = -0.0006;
        key.shadow.normalBias = 0.03;
        this.scene.add(key, key.target);
        const rim = new DirectionalLight('#7fb6ff', 0.9);
        rim.position.set(9, 6, -12);
        this.scene.add(rim);
        this.foodLight = new PointLight('#ff4a3a', 6, 6.5, 1.6);
        this.foodLight.position.set(0, 1.2, 0);
        this.scene.add(this.foodLight);
        this.flashLight = new PointLight('#ff5a4a', 0, 9, 1.4);
        this.scene.add(this.flashLight);
    }

    /**
     * No board, stand or frame: the field is 400 separate glass tiles floating in the dark.
     * Tiles sink and light up under the snake, warm up near the apple and ripple when it is
     * eaten; the edge is simply where the tiles end, over a soft glow in the void.
     */
    buildBoard() {
        this.tileGeometry = this.track(roundedCube(0.1));
        this.tileMaterial = this.track(new MeshPhysicalMaterial({
            color: '#ffffff', roughness: 0.32, metalness: 0.1, clearcoat: 0.8, clearcoatRoughness: 0.25
        }));
        this.tiles = new InstancedMesh(this.tileGeometry, this.tileMaterial, GRID * GRID);
        this.tiles.receiveShadow = true;
        this.tiles.castShadow = true;
        this.tiles.frustumCulled = false;
        this.tileDip = new Float32Array(GRID * GRID);
        this.tileLit = new Float32Array(GRID * GRID);
        this.tileHeat = new Float32Array(GRID * GRID);
        this.tileBase = Array.from({ length: GRID * GRID }, (_, i) => {
            const x = i % GRID;
            const y = Math.floor(i / GRID);
            const shade = (x + y) % 2 ? 0.92 : 1.08;
            return new Color('#141d2b').multiplyScalar(shade * (0.94 + Math.random() * 0.12));
        });
        this.tileGlow = new Color('#2bd673');
        this.tileWarm = new Color('#ff6a3d');
        this.tileGold = new Color('#ffc23d');
        this.ripples = [];
        this.updateTiles(0);
        this.scene.add(this.tiles);

        // a faint glow under the platform makes it hover over the void
        const under = new Mesh(
            this.track(new PlaneGeometry(GRID * 2.4, GRID * 2.4)),
            this.track(new MeshBasicMaterial({
                map: this.track(radialTexture([[0, 'rgba(60,220,140,0.55)'], [0.45, 'rgba(30,120,90,0.18)'], [1, 'rgba(0,0,0,0)']])),
                transparent: true, blending: AdditiveBlending, depthWrite: false
            }))
        );
        under.rotation.x = -Math.PI / 2;
        under.position.y = -2.6;
        this.scene.add(under);
    }

    /** Tiles react to the snake, the apple and ripples; drawing only. */
    updateTiles(dt) {
        const game = this.game;
        const occupied = new Uint8Array(GRID * GRID);
        game.snake.forEach(segment => {
            if (segment.x >= 0 && segment.x < GRID && segment.y >= 0 && segment.y < GRID) occupied[segment.y * GRID + segment.x] = 1;
        });
        const food = this.shownFood || game.food;
        const gold = Boolean(food?.isGold);
        const follow = Math.min(1, dt * 10);
        this.ripples = this.ripples.filter(ripple => this.time - ripple.born < 1.6);
        for (let i = 0; i < GRID * GRID; i++) {
            const x = i % GRID;
            const y = Math.floor(i / GRID);
            this.tileDip[i] += ((occupied[i] ? 1 : 0) - this.tileDip[i]) * follow;
            this.tileLit[i] = Math.max(occupied[i] ? 1 : 0, this.tileLit[i] - dt * 1.4);
            const fd = food ? Math.hypot(food.x - x, food.y - y) : 99;
            this.tileHeat[i] = Math.max(0, 1 - fd / 2.6);
            let lift = -this.tileDip[i] * 0.08;
            this.ripples.forEach(ripple => {
                const age = this.time - ripple.born;
                const dist = Math.hypot(ripple.x - x, ripple.y - y);
                if (dist > age * 9) return;
                lift += Math.sin(dist * 1.3 - age * 11) * 0.16 * Math.exp(-age * 2.4) * Math.exp(-dist * 0.12);
            });
            if (!this.reducedMotion) lift += Math.sin(this.time * 1.1 + x * 0.45 + y * 0.3) * 0.015;
            this.dummy.position.set(cellX(x), -0.14 + lift, cellZ(y));
            this.dummy.rotation.set(0, 0, 0);
            this.dummy.scale.set(0.94, 0.26, 0.94);
            this.dummy.updateMatrix();
            this.tiles.setMatrixAt(i, this.dummy.matrix);
            this.colorTmp.copy(this.tileBase[i]);
            this.colorTmp.lerp(this.tileGlow, this.tileLit[i] * 0.45);
            this.colorTmp.lerp(gold ? this.tileGold : this.tileWarm, this.tileHeat[i] * 0.4 * (0.75 + 0.25 * Math.sin(this.time * 4)));
            this.tiles.setColorAt(i, this.colorTmp);
        }
        this.tiles.instanceMatrix.needsUpdate = true;
        if (this.tiles.instanceColor) this.tiles.instanceColor.needsUpdate = true;
    }

    buildSnake() {
        this.cubeGeometry = this.track(roundedCube());
        this.bodyMaterial = this.track(new MeshPhysicalMaterial({
            color: '#ffffff', roughness: 0.28, metalness: 0.02, clearcoat: 0.7, clearcoatRoughness: 0.2, emissive: '#06311a', emissiveIntensity: 0.25
        }));
        this.body = new InstancedMesh(this.cubeGeometry, this.bodyMaterial, MAX_SEGMENTS * 2);
        this.body.castShadow = true;
        this.body.receiveShadow = true;
        this.body.frustumCulled = false;
        this.body.count = 0;
        const white = new Color('#ffffff');
        for (let i = 0; i < MAX_SEGMENTS * 2; i++) this.body.setColorAt(i, white);
        this.scene.add(this.body);

        this.head = new Group();
        this.headMaterial = this.track(new MeshPhysicalMaterial({
            color: COLORS.head, roughness: 0.26, clearcoat: 0.9, clearcoatRoughness: 0.15, sheen: 0.5, sheenColor: new Color('#d9ffe7')
        }));
        const skull = new Mesh(this.cubeGeometry, this.headMaterial);
        skull.scale.set(1.02, 0.84, 1.1);
        skull.castShadow = true;
        this.head.add(skull);
        const eyeGeometry = this.track(new SphereGeometry(1, 20, 14));
        const eyeWhite = this.track(new MeshPhysicalMaterial({ color: '#f8fafc', roughness: 0.15, clearcoat: 1 }));
        const pupil = this.track(new MeshPhysicalMaterial({ color: '#05070a', roughness: 0.1, clearcoat: 1 }));
        this.pupils = [];
        [-1, 1].forEach(side => {
            const eye = new Mesh(eyeGeometry, eyeWhite);
            eye.position.set(side * 0.26, 0.32, 0.26);
            eye.scale.setScalar(0.2);
            const iris = new Mesh(eyeGeometry, pupil);
            iris.position.set(side * 0.28, 0.36, 0.4);
            iris.scale.setScalar(0.1);
            this.head.add(eye, iris);
            this.pupils.push(iris);
        });
        const nostrilMaterial = this.track(new MeshBasicMaterial({ color: '#0b3d22' }));
        [-1, 1].forEach(side => {
            const nostril = new Mesh(eyeGeometry, nostrilMaterial);
            nostril.position.set(side * 0.12, 0.2, 0.52);
            nostril.scale.set(0.035, 0.025, 0.02);
            this.head.add(nostril);
        });
        this.tongue = new Group();
        const tongueMaterial = this.track(new MeshStandardMaterial({ color: '#ff3b5c', roughness: 0.4 }));
        const tongueGeometry = this.track(new BoxGeometry(0.06, 0.02, 0.36));
        const stem = new Mesh(tongueGeometry, tongueMaterial);
        stem.position.z = 0.18;
        const forkGeometry = this.track(new BoxGeometry(0.04, 0.02, 0.14));
        [-1, 1].forEach(side => {
            const fork = new Mesh(forkGeometry, tongueMaterial);
            fork.position.set(side * 0.035, 0, 0.4);
            fork.rotation.y = side * 0.45;
            this.tongue.add(fork);
        });
        this.tongue.add(stem);
        this.tongue.position.set(0, -0.08, 0.46);
        this.tongue.scale.set(1, 1, 0.001);
        this.head.add(this.tongue);
        this.scene.add(this.head);

        this.colorNear = new Color(COLORS.bodyNear);
        this.colorFar = new Color(COLORS.bodyFar);
        this.colorStripe = new Color(COLORS.stripe);
        this.colorDead = new Color(COLORS.dead);
        this.colorGold = new Color(COLORS.gold);
        this.colorHead = new Color(COLORS.head);
        this.points = [];
    }

    buildFood() {
        this.food = new Group();
        this.apple = new Group();
        const appleGeometry = this.track(new SphereGeometry(0.36, 32, 24));
        this.appleMaterial = this.track(new MeshPhysicalMaterial({
            color: COLORS.apple, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08, emissive: '#5c0603', emissiveIntensity: 0.5
        }));
        const fruit = new Mesh(appleGeometry, this.appleMaterial);
        fruit.scale.set(1, 0.9, 1);
        fruit.castShadow = true;
        const stem = new Mesh(
            this.track(new CylinderGeometry(0.03, 0.04, 0.22, 8)),
            this.track(new MeshStandardMaterial({ color: '#5b3a1e', roughness: 0.8 }))
        );
        stem.position.set(0.02, 0.38, 0);
        stem.rotation.z = -0.25;
        const leaf = new Mesh(
            this.track(new SphereGeometry(0.16, 16, 8)),
            this.track(new MeshStandardMaterial({ color: '#3ccf5a', roughness: 0.45, emissive: '#0c3a16', emissiveIntensity: 0.4 }))
        );
        leaf.position.set(0.13, 0.42, 0);
        leaf.scale.set(1, 0.22, 0.5);
        leaf.rotation.z = 0.5;
        this.apple.add(fruit, stem, leaf);

        this.goldMaterial = this.track(new MeshPhysicalMaterial({
            color: COLORS.gold, metalness: 1, roughness: 0.18, clearcoat: 0.6, emissive: '#7a4b00', emissiveIntensity: 0.55
        }));
        this.goldApple = new Group();
        const goldFruit = new Mesh(appleGeometry, this.goldMaterial);
        goldFruit.scale.set(1.08, 0.96, 1.08);
        goldFruit.castShadow = true;
        const goldStem = stem.clone();
        goldStem.material = this.goldMaterial;
        const goldLeaf = leaf.clone();
        goldLeaf.material = this.goldMaterial;
        this.goldApple.add(goldFruit, goldStem, goldLeaf);

        this.glowTexture = this.track(radialTexture([[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(255,255,255,0.45)'], [1, 'rgba(255,255,255,0)']]));
        this.glowMaterial = this.track(new MeshBasicMaterial({
            map: this.glowTexture, color: '#ff5a46', transparent: true, blending: AdditiveBlending, depthWrite: false, opacity: 0.8
        }));
        this.glow = new Mesh(this.track(new PlaneGeometry(3.2, 3.2)), this.glowMaterial);
        this.glow.renderOrder = 2;
        this.ringMaterial = this.track(new MeshBasicMaterial({
            color: '#ff5a46', transparent: true, blending: AdditiveBlending, depthWrite: false, opacity: 0.5
        }));
        this.foodRing = new Mesh(this.track(new RingGeometry(0.5, 0.58, 48)), this.ringMaterial);
        this.foodRing.rotation.x = -Math.PI / 2;
        this.foodRing.position.y = 0.02;

        // Small sparks that circle a golden apple.
        this.sparkGeometry = this.track(new BoxGeometry(0.07, 0.07, 0.07));
        this.sparkMaterial = this.track(new MeshBasicMaterial({ color: '#ffe48a', transparent: true, blending: AdditiveBlending, depthWrite: false }));
        this.orbit = new Group();
        for (let i = 0; i < 7; i++) {
            const spark = new Mesh(this.sparkGeometry, this.sparkMaterial);
            spark.userData.phase = (i / 7) * Math.PI * 2;
            this.orbit.add(spark);
        }

        this.fruitHolder = new Group();
        this.fruitHolder.add(this.apple, this.goldApple, this.orbit);
        this.food.add(this.fruitHolder, this.foodRing);
        this.scene.add(this.food, this.glow);
    }

    buildEffects() {
        this.particleMaterial = this.track(new MeshBasicMaterial({ color: '#ffffff', transparent: true, blending: AdditiveBlending, depthWrite: false }));
        this.particleMesh = new InstancedMesh(this.cubeGeometry, this.particleMaterial, PARTICLES);
        this.particleMesh.frustumCulled = false;
        this.particleMesh.count = 0;
        const white = new Color('#ffffff');
        for (let i = 0; i < PARTICLES; i++) this.particleMesh.setColorAt(i, white);
        this.particleMesh.renderOrder = 3;
        this.scene.add(this.particleMesh);
        this.particles = [];

        this.waves = [];
        const waveGeometry = this.track(new RingGeometry(0.82, 1, 64));
        for (let i = 0; i < 4; i++) {
            const material = this.track(new MeshBasicMaterial({ color: '#ffffff', transparent: true, blending: AdditiveBlending, depthWrite: false, opacity: 0 }));
            const mesh = new Mesh(waveGeometry, material);
            mesh.rotation.x = -Math.PI / 2;
            mesh.visible = false;
            this.scene.add(mesh);
            this.waves.push({ mesh, material, born: -10, life: 0.55, size: 2 });
        }

        this.popups = [];
        this.popupTextures = new Map();
        const popupGeometry = this.track(new PlaneGeometry(1.7, 0.85));
        for (let i = 0; i < 3; i++) {
            const material = this.track(new MeshBasicMaterial({ transparent: true, depthWrite: false, depthTest: false, opacity: 0 }));
            const mesh = new Mesh(popupGeometry, material);
            mesh.visible = false;
            mesh.renderOrder = 5;
            this.scene.add(mesh);
            this.popups.push({ mesh, material, born: -10, origin: new Vector3() });
        }
    }

    // --- Layout ------------------------------------------------------------------

    resize() {
        const width = this.host.clientWidth || 1;
        const height = this.host.clientHeight || 1;
        this.renderer.setSize(width, height, false);
        this.camera.aspect = width / height;
        this.fitCamera();
    }

    /** Frames the platform from above along the fixed pitch, centred in the view. */
    fitCamera() {
        const direction = new Vector3(0, Math.sin(CAMERA_PITCH), Math.cos(CAMERA_PITCH));
        const extent = GRID / 2 + 1.25;
        const corners = [];
        [-extent, extent].forEach(x => [-extent, extent].forEach(z => [-1.1, 0.6].forEach(y => corners.push(new Vector3(x, y, z)))));
        const width = this.host.clientWidth || 1;
        const height = this.host.clientHeight || 1;
        const { distance } = fitCameraToPoints(this.camera, {
            target: this.cameraTarget,
            direction,
            points: corners,
            width,
            height,
            fillX: 1.9,
            fillY: 1.9,
            near: 10,
            far: 160
        });
        this.cameraDistance = distance;
        this.cameraDirection = direction;
        // Only the floor beyond the board fades into the background.
        this.scene.fog.near = distance + 6;
        this.scene.fog.far = distance + 45;
        this.placeCamera(0, 0, 0);
    }

    placeCamera(offsetX, offsetZ, shake) {
        this.lookAt.set(this.cameraTarget.x + offsetX, this.cameraTarget.y, this.cameraTarget.z + offsetZ);
        this.camera.position.copy(this.lookAt).addScaledVector(this.cameraDirection, this.cameraDistance);
        if (shake) {
            this.camera.position.x += (Math.random() - 0.5) * shake;
            this.camera.position.y += (Math.random() - 0.5) * shake;
        }
        this.camera.lookAt(this.lookAt);
    }

    // --- Game events -------------------------------------------------------------

    onEat(meal) {
        // The board shows the snake one step behind the rules: the apple stays until the head reaches it.
        if (this.pendingMeal) this.consumeMeal();
        this.pendingMeal = meal;
    }

    onGameOver({ won, crash }) {
        if (this.pendingMeal) this.consumeMeal();
        const head = this.game.snake[0];
        const direction = crash ? { x: crash.x - head.x, y: crash.y - head.y } : { ...this.game.dir };
        this.death = { won, start: this.time, direction, popped: new Set() };
        if (!won) {
            this.shake = this.reducedMotion ? 0 : 0.55;
            this.flashLight.color.set('#ff4636');
            this.flashLight.position.set(cellX(head.x), 1.4, cellZ(head.y));
            this.flashLight.intensity = 22;
        } else {
            this.flashLight.color.set('#ffd34d');
            this.flashLight.position.set(0, 4, 0);
            this.flashLight.intensity = 30;
        }
    }

    consumeMeal() {
        const meal = this.pendingMeal;
        this.pendingMeal = null;
        if (!meal) return;
        const x = cellX(meal.x);
        const z = cellZ(meal.y);
        const color = meal.isGold ? '#ffd34d' : '#ff5a46';
        this.burst(x, 0.5, z, color, meal.isGold ? 34 : 22, meal.isGold ? 4.8 : 3.6);
        this.burst(x, 0.5, z, '#9dffbf', 8, 2.4);
        this.wave(x, z, color, meal.isGold ? 3.6 : 2.4);
        this.ripples.push({ x: meal.x, y: meal.y, born: this.time });
        this.popup(x, z, `+${meal.points}`, meal.isGold ? '#ffd34d' : '#ffffff');
        this.meals.push({ step: meal.step, gold: meal.isGold });
        this.gulpAt = this.time;
        this.shownFood = { ...this.game.food, bornAt: this.time };
    }

    burst(x, y, z, color, count, speed) {
        for (let i = 0; i < count; i++) {
            if (this.particles.length >= PARTICLES) this.particles.shift();
            const angle = Math.random() * Math.PI * 2;
            const lift = 0.4 + Math.random() * 0.9;
            const velocity = speed * (0.45 + Math.random() * 0.55);
            this.particles.push({
                position: new Vector3(x, y, z),
                velocity: new Vector3(Math.cos(angle) * velocity, lift * speed, Math.sin(angle) * velocity),
                life: 0.55 + Math.random() * 0.45,
                age: 0,
                size: 0.08 + Math.random() * 0.1,
                spin: Math.random() * 6,
                color: new Color(color)
            });
        }
    }

    wave(x, z, color, size) {
        const wave = this.waves.find(item => this.time - item.born > item.life) || this.waves[0];
        wave.born = this.time;
        wave.size = size;
        wave.material.color.set(color);
        wave.mesh.position.set(x, 0.03, z);
        wave.mesh.visible = true;
    }

    popup(x, z, text, color) {
        const popup = this.popups.find(item => this.time - item.born > 0.9) || this.popups[0];
        const key = `${text}|${color}`;
        if (!this.popupTextures.has(key)) this.popupTextures.set(key, this.track(textTexture(text, color)));
        popup.material.map = this.popupTextures.get(key);
        popup.material.needsUpdate = true;
        popup.born = this.time;
        popup.origin.set(x, 1.1, z);
        popup.mesh.visible = true;
    }

    // --- Frame -------------------------------------------------------------------

    frame(timestamp) {
        if (this.disposed) return;
        const dt = this.lastFrame ? Math.min(0.05, Math.max(0, (timestamp - this.lastFrame) / 1000)) : 0;
        this.lastFrame = timestamp;
        this.time += dt;
        const game = this.game;
        const progress = game.getStepProgress(performance.now());

        if (this.pendingMeal && (game.stepCount > this.pendingMeal.step || progress >= 0.86)) this.consumeMeal();
        if (!this.pendingMeal && !game.isWon
            && (this.shownFood.x !== game.food.x || this.shownFood.y !== game.food.y || this.shownFood.isGold !== game.food.isGold)) {
            this.shownFood = { ...game.food, bornAt: this.time };
        }

        this.updateSnake(progress, dt);
        this.updateFood(dt);
        this.updateTiles(dt);
        this.updateEffects(dt);

        const head = this.points[0];
        const follow = this.reducedMotion || !head ? 0 : 0.07;
        this.shake = Math.max(0, this.shake - dt * 1.1);
        this.placeCamera(head ? head.x * follow : 0, head ? head.z * follow : 0, this.shake * this.shake);
        this.flashLight.intensity = Math.max(0, this.flashLight.intensity - dt * 30);
        this.renderer.render(this.scene, this.camera);
    }

    /** Interpolated centre of every segment between the previous and the current step. */
    segmentPoints(progress) {
        const { snake, prevSnake } = this.game;
        const points = this.points;
        points.length = snake.length;
        for (let i = 0; i < snake.length; i++) {
            const to = snake[i];
            const from = prevSnake[i] || to;
            const point = points[i] || (points[i] = { x: 0, z: 0 });
            point.x = cellX(lerp(from.x, to.x, progress));
            point.z = cellZ(lerp(from.y, to.y, progress));
        }
        return points;
    }

    updateSnake(progress, dt) {
        const game = this.game;
        const points = this.segmentPoints(progress);
        const count = points.length;
        const death = this.death;
        const deathAge = death ? this.time - death.start : 0;
        const motion = this.reducedMotion ? 0 : 1;
        const idle = game.isWaitingForStart;
        const swallow = this.meals.map(meal => (game.stepCount - meal.step) + progress - 1).filter(at => at > -0.5 && at < count + 1);
        this.meals = this.meals.filter(meal => game.stepCount - meal.step < count + 2);

        // Colour fade for the end of a round.
        const fade = death && !death.won ? clamp01(deathAge / 0.45) : 0;
        const gold = death && death.won ? clamp01(deathAge / 0.6) : 0;
        const popStart = 0.35;
        const popEvery = Math.min(0.035, 0.6 / Math.max(1, count));

        let instance = 0;
        const placeCube = (x, z, size, yaw, color, lift = 0) => {
            this.dummy.position.set(x, size * 0.5 + 0.02 + lift, z);
            this.dummy.rotation.set(0, yaw, 0);
            this.dummy.scale.set(size, size * 0.92, size);
            this.dummy.updateMatrix();
            this.body.setMatrixAt(instance, this.dummy.matrix);
            this.body.setColorAt(instance, color);
            instance += 1;
        };

        const segmentSize = (i) => {
            const fromTail = count - 1 - i;
            let size = SEGMENT_SIZE * (fromTail < 6 ? 0.62 + 0.38 * (fromTail / 6) : 1);
            swallow.forEach(at => { size *= 1 + 0.34 * Math.exp(-((i - at) ** 2) / 0.7); });
            if (idle) size *= 1 + 0.025 * Math.sin(this.time * 3 - i * 0.5);
            if (death && !death.won) {
                const popAt = popStart + i * popEvery;
                if (deathAge > popAt) {
                    if (!death.popped.has(i)) {
                        death.popped.add(i);
                        this.burst(points[i].x, 0.4, points[i].z, '#7dffb0', 3, 2.2);
                    }
                    size *= Math.max(0, 1 - (deathAge - popAt) / 0.14);
                }
            }
            return size;
        };

        const segmentColor = (i) => {
            const physical = game.stepCount - i;
            const along = count > 1 ? i / (count - 1) : 0;
            this.colorTmp.copy(this.colorNear).lerp(this.colorFar, along);
            if (((physical % 4) + 4) % 4 === 0) this.colorTmp.lerp(this.colorStripe, 0.55);
            if (fade) this.colorTmp.lerp(this.colorDead, fade);
            if (gold) this.colorTmp.lerp(this.colorGold, clamp01(gold * 1.6 - along * 0.6));
            return this.colorTmp;
        };

        const wave = (i) => motion * (idle ? 0 : 0.035 * Math.sin(this.time * 9 - i * 0.8));

        for (let i = 1; i < count; i++) {
            const point = points[i];
            const ahead = points[i - 1];
            const yaw = Math.atan2(ahead.x - point.x, ahead.z - point.z) || 0;
            const size = segmentSize(i);
            if (size > 0.01) placeCube(point.x, point.z, size, yaw, segmentColor(i), wave(i));
            // A bridge halfway between neighbours keeps the body continuous through turns.
            const bridgeSize = Math.min(size, segmentSize(i - 1)) * 0.92;
            if (bridgeSize > 0.01) {
                placeCube((point.x + ahead.x) / 2, (point.z + ahead.z) / 2, bridgeSize, yaw, segmentColor(i), wave(i - 0.5));
            }
        }
        this.body.count = instance;
        this.body.instanceMatrix.needsUpdate = true;
        if (this.body.instanceColor) this.body.instanceColor.needsUpdate = true;

        // Head: faces where it is going, nods while it waits and lunges into whatever killed it.
        const head = points[0];
        const moving = game.prevSnake[0] && (game.prevSnake[0].x !== game.snake[0].x || game.prevSnake[0].y !== game.snake[0].y) && progress < 1;
        let targetYaw = moving
            ? Math.atan2(game.snake[0].x - game.prevSnake[0].x, game.snake[0].y - game.prevSnake[0].y)
            : Math.atan2(game.dir.x, game.dir.y);
        if (idle && motion) targetYaw += Math.sin(this.time * 1.3) * 0.35;
        this.headYaw += angleDelta(this.headYaw, targetYaw) * Math.min(1, dt * 16);

        let lunge = 0;
        let headScale = 1;
        if (death && !death.won) {
            lunge = deathAge < 0.3 ? Math.sin((deathAge / 0.3) * Math.PI) * 0.32 : 0;
            headScale = 1 - 0.12 * clamp01((deathAge - 0.3) / 0.4);
        }
        const gulp = this.gulpAt !== undefined ? Math.exp(-(((this.time - this.gulpAt) * 9) ** 2)) : 0;
        headScale *= 1 + gulp * 0.16;
        const dirX = death ? Math.sign(death.direction.x) : 0;
        const dirZ = death ? Math.sign(death.direction.y) : 0;
        this.head.position.set(head.x + dirX * lunge, 0.43 + wave(0) + (idle ? 0.03 * Math.sin(this.time * 3) : 0), head.z + dirZ * lunge);
        this.head.rotation.set(death && !death.won ? -0.12 * clamp01(deathAge / 0.3) : 0, this.headYaw, death && !death.won ? 0.22 * fade : 0);
        this.head.scale.setScalar(Math.max(0.001, headScale));
        this.head.visible = headScale > 0.01;
        this.headMaterial.color.copy(this.colorHead).lerp(this.colorDead, fade).lerp(this.colorGold, gold);
        this.pupils.forEach(pupilMesh => pupilMesh.scale.setScalar(0.1 * (1 - fade * 0.9)));

        // The tongue flicks out now and then.
        const flick = (this.time * 0.9) % 2.2;
        const out = !death && flick < 0.32 ? Math.sin((flick / 0.32) * Math.PI) : 0;
        this.tongue.scale.z = Math.max(0.001, out * motion);
        this.tongue.rotation.y = Math.sin(this.time * 40) * 0.15 * out;
    }

    updateFood(dt) {
        const game = this.game;
        const shown = this.shownFood;
        const visible = !(game.isWon && !this.pendingMeal);
        this.food.visible = visible;
        this.glow.visible = visible;
        if (!visible) {
            this.foodLight.intensity = Math.max(0, this.foodLight.intensity - dt * 20);
            return;
        }
        const x = cellX(shown.x);
        const z = cellZ(shown.y);
        const gold = Boolean(shown.isGold);
        const age = shown.bornAt < 0 ? 1 : this.time - shown.bornAt;
        const pop = age < 0.5 ? Math.max(0.001, easeOutBack(clamp01(age / 0.5))) : 1;
        const bob = this.reducedMotion ? 0 : Math.sin(this.time * 3) * 0.08;
        this.apple.visible = !gold;
        this.goldApple.visible = gold;
        this.orbit.visible = gold;
        this.food.position.set(x, 0, z);
        this.fruitHolder.position.y = 0.48 + bob;
        this.fruitHolder.rotation.y += dt * (gold ? 2.2 : 1.1);
        this.fruitHolder.scale.setScalar(pop);
        if (gold) {
            this.orbit.children.forEach(spark => {
                const angle = spark.userData.phase + this.time * 2.4;
                spark.position.set(Math.cos(angle) * 0.62, Math.sin(this.time * 3 + spark.userData.phase) * 0.18, Math.sin(angle) * 0.62);
                spark.rotation.set(this.time * 3, this.time * 2, 0);
            });
        }
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 4);
        const color = gold ? '#ffcc3d' : '#ff4a3a';
        this.glowMaterial.color.set(color);
        this.glowMaterial.opacity = (0.55 + 0.25 * pulse) * pop;
        this.glow.position.set(x, 0.5 + bob, z);
        this.glow.quaternion.copy(this.camera.quaternion);
        this.glow.scale.setScalar((gold ? 1.25 : 1) * (0.9 + 0.12 * pulse) * pop);
        this.ringMaterial.color.set(color);
        const ringPhase = (this.time * 0.9) % 1;
        this.foodRing.scale.setScalar(0.8 + ringPhase * 1.1);
        this.ringMaterial.opacity = (1 - ringPhase) * 0.55 * pop;
        this.foodLight.color.set(color);
        this.foodLight.position.set(x, 1.1, z);
        this.foodLight.intensity = (gold ? 9 : 6) * (0.8 + 0.2 * pulse) * pop;
    }

    updateEffects(dt) {
        let used = 0;
        this.particles = this.particles.filter(particle => {
            particle.age += dt;
            if (particle.age >= particle.life) return false;
            particle.velocity.y -= 9.5 * dt;
            particle.position.addScaledVector(particle.velocity, dt);
            if (particle.position.y < 0.05) {
                particle.position.y = 0.05;
                particle.velocity.y *= -0.4;
                particle.velocity.x *= 0.7;
                particle.velocity.z *= 0.7;
            }
            const k = 1 - particle.age / particle.life;
            this.dummy.position.copy(particle.position);
            this.dummy.rotation.set(particle.spin * particle.age, particle.spin * 0.7 * particle.age, 0);
            this.dummy.scale.setScalar(particle.size * (0.3 + 0.7 * k));
            this.dummy.updateMatrix();
            this.particleMesh.setMatrixAt(used, this.dummy.matrix);
            this.colorTmp.copy(particle.color).multiplyScalar(0.4 + 0.9 * k);
            this.particleMesh.setColorAt(used, this.colorTmp);
            used += 1;
            return true;
        });
        this.particleMesh.count = used;
        this.particleMesh.instanceMatrix.needsUpdate = true;
        if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;

        this.waves.forEach(wave => {
            const k = (this.time - wave.born) / wave.life;
            wave.mesh.visible = k >= 0 && k < 1;
            if (!wave.mesh.visible) return;
            wave.mesh.scale.setScalar(0.2 + wave.size * (1 - (1 - k) ** 3));
            wave.material.opacity = (1 - k) * 0.85;
        });

        this.popups.forEach(popup => {
            const k = (this.time - popup.born) / 0.9;
            popup.mesh.visible = k >= 0 && k < 1;
            if (!popup.mesh.visible) return;
            popup.mesh.position.copy(popup.origin);
            popup.mesh.position.y += k * 1.3;
            popup.mesh.quaternion.copy(this.camera.quaternion);
            popup.mesh.scale.setScalar(0.7 + 0.3 * easeOutBack(clamp01(k * 3)));
            popup.material.opacity = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
        });

        // A won round keeps raining golden sparks for a moment.
        if (this.death?.won && this.time - this.death.start < 1.6 && Math.random() < 0.6) {
            const point = this.points[Math.floor(Math.random() * this.points.length)];
            if (point) this.burst(point.x, 0.6, point.z, Math.random() < 0.5 ? '#ffd34d' : '#9dffbf', 2, 3);
        }
    }

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        this.resizeObserver?.disconnect();
        this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
        this.body.dispose();
        this.particleMesh.dispose();
        this.disposables.forEach(item => item?.dispose?.());
        this.envTarget?.dispose();
        this.renderer.dispose();
        this.renderer.forceContextLoss?.();
        this.canvas.remove();
    }
}
