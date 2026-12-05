/**
 * CPU reference geometry for the floor panels, used by the GLSL tests.
 * Pure functions: every input is read-only.
 *
 * Panel convention (Three.js rotation around Y):
 *   worldX =  cos(angle) * localX + sin(angle) * localZ
 *   worldZ = -sin(angle) * localX + cos(angle) * localZ
 *
 * The box sits on floorY, is centered on (x, z) and spans `width` along the
 * local X axis, `depth` along local Z and `height` upwards along Y.
 */

const HALF = 0.5;

/** World (x, z) to the panel's local frame. */
function localize(worldX, worldZ, panel, cos, sin) {
  const px = worldX - panel.x;
  const pz = worldZ - panel.z;
  return [cos * px - sin * pz, sin * px + cos * pz];
}

/**
 * Parametric distance to the first positive crossing of the oriented box.
 * The returned t is measured along `direction` as provided (not normalized).
 * Returns null when the ray never enters the box at t > 0. An origin inside
 * the box yields the exit point.
 */
export function panelRayDistance(origin, direction, panel) {
  const cos = Math.cos(panel.angle);
  const sin = Math.sin(panel.angle);

  // Origin relative to the panel center, in the panel's local frame.
  const [originX, originZ] = localize(origin[0], origin[2], panel, cos, sin);
  const o = [originX, origin[1] - panel.floorY, originZ];

  // Directions are free vectors: only the linear part of the transform applies.
  const d = [
    cos * direction[0] - sin * direction[2],
    direction[1],
    sin * direction[0] + cos * direction[2],
  ];

  const min = [-panel.width * HALF, 0, -panel.depth * HALF];
  const max = [panel.width * HALF, panel.height, panel.depth * HALF];

  let tNear = -Infinity;
  let tFar = Infinity;

  for (let axis = 0; axis < 3; axis += 1) {
    if (Math.abs(d[axis]) < 1e-12) {
      // Parallel to this slab: no division, only a containment test.
      if (o[axis] < min[axis] || o[axis] > max[axis]) return null;
      continue;
    }

    let t1 = (min[axis] - o[axis]) / d[axis];
    let t2 = (max[axis] - o[axis]) / d[axis];
    if (t1 > t2) {
      const swap = t1;
      t1 = t2;
      t2 = swap;
    }

    if (t1 > tNear) tNear = t1;
    if (t2 < tFar) tFar = t2;
    if (tNear > tFar) return null;
  }

  if (tNear > 1e-9) return tNear;
  return tFar > 1e-9 ? tFar : null;
}

/**
 * Signed Euclidean distance in the XZ plane to the oriented width x depth
 * rectangle: negative inside, zero on the border, positive outside.
 */
export function signedFootprintDistance(pointXZ, panel) {
  const cos = Math.cos(panel.angle);
  const sin = Math.sin(panel.angle);

  const [localX, localZ] = localize(pointXZ[0], pointXZ[1], panel, cos, sin);

  const qx = Math.abs(localX) - panel.width * HALF;
  const qz = Math.abs(localZ) - panel.depth * HALF;

  const outside = Math.hypot(Math.max(qx, 0), Math.max(qz, 0));
  const inside = Math.min(Math.max(qx, qz), 0);
  return outside + inside;
}
