import { Vector3 } from '../../../libs/three.games.min.js';

/**
 * Camera framing shared by the 3D games. Each game keeps its own angle (Tetris
 * from the side, Snake from above, 2048 from low down); this only frames it.
 */

/** Unit vector from the target toward the camera: azimuth turns around the
 *  vertical axis (0 = straight in front), elevation lifts above the horizon. */
export function viewDirection(azimuth, elevation) {
    return new Vector3(
        Math.sin(azimuth) * Math.cos(elevation),
        Math.sin(elevation),
        Math.cos(azimuth) * Math.cos(elevation)
    );
}

/**
 * Moves the camera along `direction` (seen from `target`) until `points` fill
 * `fillX` × `fillY` of the frame in normalised device units (2 = the whole
 * frame), then shifts the lens so they sit in its middle: seen at an angle, an
 * object's outline is not centred on the point the camera looks at.
 *
 * @returns {{ distance: number }}
 */
export function fitCameraToPoints(camera, { target, direction, points, width, height, fillX = 1.84, fillY = 1.84, near = 1, far = 240 }) {
    camera.clearViewOffset();
    const probe = new Vector3();
    const measure = distance => {
        camera.position.copy(target).addScaledVector(direction, distance);
        camera.lookAt(target);
        camera.updateMatrixWorld();
        camera.updateProjectionMatrix();
        const box = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
        for (const point of points) {
            probe.copy(point).project(camera);
            box.minX = Math.min(box.minX, probe.x);
            box.maxX = Math.max(box.maxX, probe.x);
            box.minY = Math.min(box.minY, probe.y);
            box.maxY = Math.max(box.maxY, probe.y);
        }
        return box;
    };
    let low = near;
    let high = far;
    for (let i = 0; i < 28; i++) {
        const mid = (low + high) / 2;
        const box = measure(mid);
        if (box.maxX - box.minX <= fillX && box.maxY - box.minY <= fillY) high = mid;
        else low = mid;
    }
    const box = measure(high);
    camera.setViewOffset(width, height,
        ((box.minX + box.maxX) / 2) * width / 2,
        -((box.minY + box.maxY) / 2) * height / 2,
        width, height);
    camera.updateProjectionMatrix();
    return { distance: high };
}
