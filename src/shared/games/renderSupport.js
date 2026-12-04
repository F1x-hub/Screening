import { Shape } from '../../../libs/three.games.min.js';

/**
 * Small helpers the 3D scenes share: the WebGL check, the rounded square every
 * tile and sticker is cut from, and a seeded random source for repeatable looks.
 */

/** Whether this document can give a WebGL context at all. */
export function isWebGLAvailable(doc = globalThis.document) {
    if (typeof globalThis.WebGLRenderingContext === 'undefined') return false;
    try {
        const canvas = doc.createElement('canvas');
        return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
    } catch {
        return false;
    }
}

/** A square of side `size` centred on the origin, corners rounded by `radius`. */
export function roundedRectShape(size, radius) {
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

/** Mulberry32: the same seed always gives the same sequence of numbers in [0, 1). */
export function mulberry32(seed) {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
