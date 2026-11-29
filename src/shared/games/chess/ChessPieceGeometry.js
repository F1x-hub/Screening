import {
    BufferAttribute,
    BufferGeometry,
    ExtrudeGeometry,
    LatheGeometry,
    Path,
    Shape,
    SphereGeometry
} from '../../../../libs/three.games.min.js';

/**
 * Turned Staunton-style pieces built from code, one geometry per piece type.
 * Units: a board square is 1. Every piece stands on y = 0. The knight faces +x
 * until the renderer turns it toward the opponent; the king's cross faces ±z.
 *
 * Bodies are lathed from a profile (radius, height). The knight's head is an
 * extruded silhouette, then carved: a narrower muzzle and brow, fuller cheeks,
 * separate ears and a scalloped mane. The bishop's mitre has its diagonal
 * slit, the rook battlements, the queen a coronet of points.
 *
 * Every geometry has two material groups: 0 is the turned wood, 1 the metal
 * fittings (the king's cross, the queen's coronet beads). Parts are merged
 * into one geometry so a piece is one mesh for shadows and picking.
 */

const LATHE_SEGMENTS = 56;
const CURVE_STEPS = 12;
export const WOOD = 0;
export const METAL = 1;

const smoothstep = (edge0, edge1, x) => {
    const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
};

/** The shared foot of every piece: a rounded disc, a bead and the cove above it. */
function footProfile(radius, coveTop, coveRadius) {
    const path = new Path();
    path.moveTo(0, 0);
    path.lineTo(radius - 0.016, 0);
    path.quadraticCurveTo(radius, 0, radius, 0.016);
    path.lineTo(radius, 0.046);
    path.quadraticCurveTo(radius, 0.066, radius - 0.022, 0.07);
    // A second, smaller bead above the first: the turned foot of a club set.
    path.quadraticCurveTo(radius - 0.006, 0.082, radius - 0.026, 0.094);
    path.quadraticCurveTo(radius - 0.016, 0.104, radius - 0.044, 0.118);
    path.quadraticCurveTo(coveRadius + 0.02, 0.135, coveRadius, coveTop);
    return path;
}

function lathe(path, steps = CURVE_STEPS) {
    const points = path.getPoints(steps);
    // Lathing needs every radius at or above zero.
    points.forEach(point => { point.x = Math.max(0, point.x); });
    return new LatheGeometry(points, LATHE_SEGMENTS);
}

/**
 * Smooth normals for a non-indexed geometry: vertices at the same place share
 * the average of the face normals that meet there at less than the crease angle.
 */
function smoothNormals(geometry, creaseDegrees = 55) {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    flat.computeVertexNormals();
    const position = flat.attributes.position;
    const normal = flat.attributes.normal;
    const groups = new Map();
    const key = index => [position.getX(index), position.getY(index), position.getZ(index)]
        .map(value => Math.round(value * 1e4)).join(',');
    for (let i = 0; i < position.count; i++) {
        const k = key(i);
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(i);
    }
    const limit = Math.cos((creaseDegrees * Math.PI) / 180);
    const result = new Float32Array(normal.count * 3);
    groups.forEach(indices => {
        indices.forEach(i => {
            const nx = normal.getX(i);
            const ny = normal.getY(i);
            const nz = normal.getZ(i);
            let sx = 0;
            let sy = 0;
            let sz = 0;
            indices.forEach(j => {
                const mx = normal.getX(j);
                const my = normal.getY(j);
                const mz = normal.getZ(j);
                if (nx * mx + ny * my + nz * mz < limit) return;
                sx += mx;
                sy += my;
                sz += mz;
            });
            const length = Math.hypot(sx, sy, sz) || 1;
            result[i * 3] = sx / length;
            result[i * 3 + 1] = sy / length;
            result[i * 3 + 2] = sz / length;
        });
    });
    flat.setAttribute('normal', new BufferAttribute(result, 3));
    if (flat !== geometry) geometry.dispose();
    return flat;
}

/**
 * Merges non-indexed copies of geometries (positions, normals, uvs) into one,
 * with one draw group per material: parts are `{ geometry, material }`.
 */
function mergeGeometries(parts) {
    const sorted = parts
        .map(part => ({ material: part.material ?? WOOD, geometry: part.geometry ?? part }))
        .sort((a, b) => a.material - b.material)
        .map(part => ({ ...part, flat: part.geometry.index ? part.geometry.toNonIndexed() : part.geometry }));
    const total = sorted.reduce((sum, part) => sum + part.flat.attributes.position.count, 0);
    const position = new Float32Array(total * 3);
    const normal = new Float32Array(total * 3);
    const uv = new Float32Array(total * 2);
    const merged = new BufferGeometry();
    let offset = 0;
    let groupStart = 0;
    let groupMaterial = sorted[0]?.material ?? WOOD;
    sorted.forEach(part => {
        if (part.material !== groupMaterial) {
            merged.addGroup(groupStart, offset - groupStart, groupMaterial);
            groupStart = offset;
            groupMaterial = part.material;
        }
        position.set(part.flat.attributes.position.array, offset * 3);
        normal.set(part.flat.attributes.normal.array, offset * 3);
        if (part.flat.attributes.uv) uv.set(part.flat.attributes.uv.array, offset * 2);
        offset += part.flat.attributes.position.count;
    });
    merged.addGroup(groupStart, offset - groupStart, groupMaterial);
    sorted.forEach(part => {
        part.geometry.dispose();
        if (part.flat !== part.geometry) part.flat.dispose();
    });
    merged.setAttribute('position', new BufferAttribute(position, 3));
    merged.setAttribute('normal', new BufferAttribute(normal, 3));
    merged.setAttribute('uv', new BufferAttribute(uv, 2));
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    return merged;
}

function pawn() {
    const path = footProfile(0.27, 0.2, 0.13);
    path.quadraticCurveTo(0.112, 0.27, 0.108, 0.3);
    // A collar of two rings under the head.
    path.quadraticCurveTo(0.17, 0.302, 0.176, 0.318);
    path.quadraticCurveTo(0.176, 0.334, 0.122, 0.338);
    path.quadraticCurveTo(0.15, 0.344, 0.148, 0.354);
    path.quadraticCurveTo(0.142, 0.364, 0.09, 0.366);
    path.lineTo(0.062, 0.37);
    path.absarc(0, 0.46, 0.112, -1.0, Math.PI / 2, false);
    return mergeGeometries([lathe(path, 16)]);
}

function rook() {
    const path = footProfile(0.295, 0.22, 0.168);
    path.quadraticCurveTo(0.156, 0.38, 0.17, 0.46);
    path.lineTo(0.186, 0.476);
    path.quadraticCurveTo(0.226, 0.478, 0.226, 0.498);
    path.quadraticCurveTo(0.226, 0.518, 0.19, 0.524);
    path.lineTo(0.198, 0.536);
    path.quadraticCurveTo(0.222, 0.54, 0.222, 0.556);
    path.lineTo(0.222, 0.624);
    path.lineTo(0.15, 0.624);
    path.lineTo(0.15, 0.59);
    path.lineTo(0, 0.59);
    const parts = [lathe(path, 14)];
    // Four wide battlements on the rim, extruded upward from y = 0.624.
    const count = 4;
    const span = (Math.PI * 2) / count;
    for (let i = 0; i < count; i++) {
        const start = i * span + span * 0.13 + Math.PI / 4;
        const end = (i + 1) * span - span * 0.13 + Math.PI / 4;
        const shape = new Shape();
        shape.absarc(0, 0, 0.214, start, end, false);
        shape.absarc(0, 0, 0.154, end, start, true);
        shape.closePath();
        const merlon = new ExtrudeGeometry(shape, {
            depth: 0.062,
            bevelEnabled: true,
            bevelThickness: 0.01,
            bevelSize: 0.008,
            bevelSegments: 2,
            curveSegments: 8
        });
        merlon.rotateX(-Math.PI / 2);
        merlon.translate(0, 0.634, 0);
        parts.push(smoothNormals(merlon, 40));
    }
    return mergeGeometries(parts);
}

/** Points along a path with outward (left-hand) normals, for building the mane. */
function samplePath(path, count) {
    const points = path.getSpacedPoints(count);
    return points.map((point, index) => {
        const prev = points[Math.max(0, index - 1)];
        const next = points[Math.min(points.length - 1, index + 1)];
        const dx = next.x - prev.x;
        const dy = next.y - prev.y;
        const length = Math.hypot(dx, dy) || 1;
        return { x: point.x, y: point.y, nx: -dy / length, ny: dx / length };
    });
}

function knight() {
    const foot = footProfile(0.295, 0.15, 0.2);
    foot.lineTo(0.2, 0.17);
    foot.lineTo(0, 0.17);

    const head = new Shape();
    head.moveTo(-0.165, 0.15);
    head.lineTo(0.15, 0.15);
    head.bezierCurveTo(0.175, 0.24, 0.1, 0.3, 0.088, 0.362);
    head.bezierCurveTo(0.12, 0.402, 0.215, 0.41, 0.262, 0.458);
    head.bezierCurveTo(0.292, 0.49, 0.29, 0.548, 0.256, 0.576);
    head.bezierCurveTo(0.2, 0.62, 0.14, 0.66, 0.092, 0.704);
    head.bezierCurveTo(0.07, 0.726, 0.05, 0.746, 0.022, 0.748);
    head.bezierCurveTo(-0.06, 0.742, -0.152, 0.682, -0.19, 0.58);
    head.bezierCurveTo(-0.232, 0.46, -0.212, 0.3, -0.165, 0.15);
    const depth = 0.17;
    const extruded = new ExtrudeGeometry(head, {
        depth,
        bevelEnabled: true,
        bevelThickness: 0.05,
        bevelSize: 0.034,
        bevelSegments: 6,
        curveSegments: 22,
        steps: 2
    });
    extruded.translate(0, 0, -depth / 2);
    // Carve the flat silhouette: a narrow muzzle and brow, full cheeks, a neck
    // that widens toward the collar.
    const position = extruded.attributes.position;
    for (let i = 0; i < position.count; i++) {
        const x = position.getX(i);
        const y = position.getY(i);
        let scale = 1;
        scale *= 1 - 0.34 * smoothstep(0.06, 0.28, x) * smoothstep(0.36, 0.46, y);
        scale *= 1 - 0.3 * smoothstep(0.6, 0.76, y);
        scale *= 1 + 0.12 * smoothstep(0.34, 0.16, y);
        scale *= 1 + 0.1 * Math.exp(-((x + 0.02) ** 2 + (y - 0.5) ** 2) / 0.008);
        position.setZ(i, position.getZ(i) * scale);
    }
    const parts = [lathe(foot), smoothNormals(extruded, 50)];

    // Two ears, standing apart above the brow.
    [-1, 1].forEach(side => {
        const ear = new Shape();
        ear.moveTo(-0.02, 0.69);
        ear.quadraticCurveTo(0.03, 0.7, 0.07, 0.712);
        ear.quadraticCurveTo(0.07, 0.78, 0.048, 0.84);
        ear.quadraticCurveTo(0.012, 0.79, -0.02, 0.69);
        const earGeometry = new ExtrudeGeometry(ear, {
            depth: 0.026,
            bevelEnabled: true,
            bevelThickness: 0.012,
            bevelSize: 0.01,
            bevelSegments: 3,
            curveSegments: 8
        });
        earGeometry.translate(0, 0, -0.013);
        earGeometry.rotateY(side * 0.18);
        earGeometry.translate(0, 0, side * 0.04);
        parts.push(smoothNormals(earGeometry, 50));
    });

    // The mane: a scalloped ridge along the back of the neck.
    const back = new Path();
    back.moveTo(0.0, 0.748);
    back.bezierCurveTo(-0.07, 0.742, -0.152, 0.682, -0.19, 0.58);
    back.bezierCurveTo(-0.224, 0.49, -0.214, 0.4, -0.2, 0.33);
    const samples = samplePath(back, 48);
    const mane = new Shape();
    const scallops = 7;
    samples.forEach((point, index) => {
        const t = index / (samples.length - 1);
        const bump = Math.abs(Math.sin(t * Math.PI * scallops)) * 0.022;
        const fade = smoothstep(0, 0.08, t) * smoothstep(1, 0.86, t);
        const out = (0.012 + bump) * fade;
        const x = point.x + point.nx * out;
        const y = point.y + point.ny * out;
        if (index === 0) mane.moveTo(x, y);
        else mane.lineTo(x, y);
    });
    for (let index = samples.length - 1; index >= 0; index--) {
        const point = samples[index];
        mane.lineTo(point.x - point.nx * 0.05, point.y - point.ny * 0.05);
    }
    mane.closePath();
    const maneGeometry = new ExtrudeGeometry(mane, {
        depth: 0.05,
        bevelEnabled: true,
        bevelThickness: 0.016,
        bevelSize: 0.008,
        bevelSegments: 3,
        curveSegments: 4
    });
    maneGeometry.translate(0, 0, -0.025);
    parts.push(smoothNormals(maneGeometry, 50));
    return mergeGeometries(parts);
}

function bishop() {
    const path = footProfile(0.3, 0.22, 0.156);
    path.quadraticCurveTo(0.13, 0.4, 0.116, 0.498);
    path.quadraticCurveTo(0.176, 0.5, 0.18, 0.52);
    path.quadraticCurveTo(0.18, 0.545, 0.115, 0.55);
    path.lineTo(0.104, 0.566);
    path.bezierCurveTo(0.172, 0.602, 0.174, 0.702, 0.122, 0.772);
    path.bezierCurveTo(0.092, 0.81, 0.052, 0.836, 0.03, 0.846);
    path.lineTo(0.012, 0.848);
    path.absarc(0, 0.878, 0.033, -1.2, Math.PI / 2, false);
    const body = lathe(path, 28);
    // The mitre's slit: a groove cut along a tilted plane, from the front and
    // the sides back to the middle.
    const position = body.attributes.position;
    // The plane meets the front of the mitre low and its axis high.
    const ny = 0.8;
    const nz = 0.6;
    const width = 0.02;
    for (let i = 0; i < position.count; i++) {
        const x = position.getX(i);
        const y = position.getY(i);
        const z = position.getZ(i);
        if (y < 0.6 || y > 0.83) continue;
        const distance = ny * (y - 0.76) + nz * z;
        if (Math.abs(distance) >= width || z < -0.04) continue;
        const depth = 0.42 * (1 - (distance / width) ** 2) * smoothstep(-0.04, 0.03, z);
        position.setX(i, x * (1 - depth));
        position.setZ(i, z * (1 - depth));
    }
    body.computeVertexNormals();
    return mergeGeometries([body]);
}

function queen() {
    const path = footProfile(0.33, 0.24, 0.17);
    path.quadraticCurveTo(0.14, 0.46, 0.12, 0.6);
    path.quadraticCurveTo(0.19, 0.6, 0.195, 0.624);
    path.quadraticCurveTo(0.195, 0.646, 0.13, 0.65);
    path.quadraticCurveTo(0.17, 0.66, 0.166, 0.676);
    path.quadraticCurveTo(0.16, 0.69, 0.124, 0.696);
    path.bezierCurveTo(0.142, 0.742, 0.19, 0.842, 0.205, 0.872);
    path.lineTo(0.2, 0.886);
    path.quadraticCurveTo(0.172, 0.89, 0.15, 0.896);
    path.bezierCurveTo(0.1, 0.92, 0.062, 0.94, 0.034, 0.95);
    path.lineTo(0.028, 0.954);
    path.absarc(0, 0.984, 0.04, -0.86, Math.PI / 2, false);
    const parts = [lathe(path, 14)];
    // The coronet: nine turned points around the rim, each tipped with a bead.
    const points = 9;
    for (let i = 0; i < points; i++) {
        const angle = (i / points) * Math.PI * 2;
        const spikePath = new Path();
        spikePath.moveTo(0, 0);
        spikePath.lineTo(0.03, 0);
        spikePath.quadraticCurveTo(0.024, 0.04, 0.01, 0.07);
        spikePath.lineTo(0, 0.074);
        const spike = new LatheGeometry(spikePath.getPoints(6), 12);
        spike.rotateZ(-0.38);
        spike.rotateY(-angle);
        spike.translate(Math.cos(angle) * 0.18, 0.872, Math.sin(angle) * 0.18);
        parts.push(spike);
        const bead = new SphereGeometry(0.022, 14, 10);
        bead.translate(Math.cos(angle) * 0.207, 0.94, Math.sin(angle) * 0.207);
        parts.push({ geometry: bead, material: METAL });
    }
    const crown = new SphereGeometry(0.03, 16, 12);
    crown.translate(0, 1.04, 0);
    parts.push({ geometry: crown, material: METAL });
    return mergeGeometries(parts);
}

function king() {
    const path = footProfile(0.34, 0.25, 0.18);
    path.quadraticCurveTo(0.15, 0.48, 0.13, 0.63);
    path.quadraticCurveTo(0.2, 0.63, 0.205, 0.655);
    path.quadraticCurveTo(0.205, 0.676, 0.14, 0.68);
    path.quadraticCurveTo(0.18, 0.69, 0.176, 0.706);
    path.quadraticCurveTo(0.17, 0.72, 0.134, 0.726);
    path.bezierCurveTo(0.15, 0.772, 0.19, 0.862, 0.2, 0.9);
    path.lineTo(0.195, 0.914);
    path.quadraticCurveTo(0.17, 0.92, 0.15, 0.928);
    path.bezierCurveTo(0.11, 0.95, 0.075, 0.972, 0.06, 0.984);
    path.lineTo(0.05, 1.0);
    path.quadraticCurveTo(0.075, 1.006, 0.074, 1.02);
    path.quadraticCurveTo(0.07, 1.034, 0.04, 1.036);
    path.lineTo(0, 1.036);
    const arm = 0.036;
    const cross = new Shape();
    cross.moveTo(-arm, 1.02);
    cross.lineTo(arm, 1.02);
    cross.lineTo(arm * 0.9, 1.14);
    cross.lineTo(0.112, 1.128);
    cross.quadraticCurveTo(0.126, 1.17, 0.112, 1.212);
    cross.lineTo(arm * 0.9, 1.2);
    cross.lineTo(arm, 1.284);
    cross.quadraticCurveTo(0, 1.3, -arm, 1.284);
    cross.lineTo(-arm * 0.9, 1.2);
    cross.lineTo(-0.112, 1.212);
    cross.quadraticCurveTo(-0.126, 1.17, -0.112, 1.128);
    cross.lineTo(-arm * 0.9, 1.14);
    cross.closePath();
    const depth = 0.046;
    const crossGeometry = new ExtrudeGeometry(cross, {
        depth,
        bevelEnabled: true,
        bevelThickness: 0.016,
        bevelSize: 0.012,
        bevelSegments: 3,
        curveSegments: 8
    });
    // Arms along x, so both players see the cross face-on.
    crossGeometry.translate(0, 0, -depth / 2);
    return mergeGeometries([lathe(path, 14), { geometry: smoothNormals(crossGeometry, 40), material: METAL }]);
}

const BUILDERS = { p: pawn, n: knight, b: bishop, r: rook, q: queen, k: king };

/** Pieces are authored for a 0.68-wide king base and drawn a fifth larger. */
export const PIECE_SCALE = 1.2;

/** Builds one geometry per piece type: { p, n, b, r, q, k }. */
export function createPieceGeometries() {
    return Object.fromEntries(Object.entries(BUILDERS).map(([type, build]) => {
        const geometry = build();
        geometry.scale(PIECE_SCALE, PIECE_SCALE, PIECE_SCALE);
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
        return [type, geometry];
    }));
}

/** Height of each piece as drawn, for keeping tall pieces in frame. */
export const PIECE_HEIGHTS = Object.freeze(Object.fromEntries(
    Object.entries({ p: 0.57, n: 0.84, b: 0.91, r: 0.7, q: 1.07, k: 1.3 }).map(([type, height]) => [type, height * PIECE_SCALE])
));
