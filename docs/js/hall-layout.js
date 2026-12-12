// Surveyed in Three world coordinates: X along the hall, Y up, Z across it.
// Keep the stair bay (-12 < X < -6, Z < -9.5) and the centre aisle clear.
export const panelFrame = { border: .05, depth: .08, plinthHeight: .15 };

export const hangingZones = [
  { id: 'mezzanine-east', kind: 'wall', centre: [16, 1.65, -9.78], width: 4, rows: 1, weight: 1, rotation: 0 },
  { id: 'mezzanine-middle', kind: 'wall', centre: [9, 1.65, -9.78], width: 3.4, rows: 1, weight: 1, rotation: 0 },
  { id: 'floor-east-negative', kind: 'floor', centre: [9, 0, -4.1], width: 6, rows: 1, weight: 2, rotation: 0 },
  { id: 'central-east', kind: 'wall', centre: [3.65, 3.15, -9.78], lift: -.2, width: 3.05, rows: 2, weight: 3, rotation: 0 },
  { id: 'central-middle', kind: 'wall', centre: [0, 3.15, -9.78], lift: .15, width: 3.05, rows: 2, weight: 3, rotation: 0 },
  { id: 'floor-middle-negative', kind: 'floor', centre: [0, 0, -4.1], width: 6, rows: 1, weight: 2, rotation: 0 },
  { id: 'central-west', kind: 'wall', centre: [-3.65, 3.15, -9.78], width: 3.05, rows: 2, weight: 3, rotation: 0 },
  { id: 'floor-west-negative', kind: 'floor', centre: [-10.8, 0, -4.1], width: 6, rows: 1, weight: 2, rotation: 0 },
  { id: 'far-wall', kind: 'wall', centre: [-16.1, 3.15, -9.78], width: 5.4, rows: 2, weight: 2, rotation: 0 },
  { id: 'windows-west', kind: 'suspended', centre: [-11.2, 2.8, 6.3], width: 5.8, rows: 1, weight: 2, rotation: Math.PI },
  { id: 'floor-west-positive', kind: 'floor', centre: [-6, 0, 4.1], width: 6, rows: 1, weight: 2, rotation: Math.PI },
  { id: 'windows-middle', kind: 'suspended', centre: [0, 2.8, 6.3], width: 5.8, rows: 1, weight: 2, rotation: Math.PI },
  { id: 'windows-east', kind: 'suspended', centre: [11.2, 2.8, 6.3], width: 5.8, rows: 1, weight: 2, rotation: Math.PI },
  { id: 'floor-east-positive', kind: 'floor', centre: [5.2, 0, 4.1], width: 6, rows: 1, weight: 2, rotation: Math.PI },
];

// Spare brick wall at X=20, away from the vent and electrical fittings.
const entryWallZones = [
  { id: 'entry-wall-left', centre: [19.78, 0, -5.8], width: 3.8, heights: [3.4, 1.95] },
  { id: 'entry-wall-right', centre: [19.78, 0, -.7], width: 4, heights: [2.5, 3.5] },
];

const foregroundZone = { id: 'floor-central-negative', centre: [-5.2, 0, -4.8], width: 4.2 };
const upperWallZone = { id: 'entry-wall-upper', centre: [19.78, 5.8, -1.4], width: 4 };

function redistributeCorner(layout, floorY) {
  // Move the existing corner contributions without changing catalogue identities
  // or disturbing any other placement. Keep room for larger future catalogues.
  const corner = layout.filter(panel => panel.zone === 'far-wall').sort((a, b) => b.position[1] - a.position[1]);
  const split = Math.ceil(corner.length / 2);
  for (const [zone, group, floor] of [[foregroundZone, corner.slice(0, split), true], [upperWallZone, corner.slice(split), false]]) {
    group.forEach((panel, slot) => {
      panel.zone = zone.id;
      panel.kind = floor ? 'floor' : 'wall';
      panel.rotation = floor ? Math.PI / 4 : -Math.PI / 2;
      panel.normal = [Math.sin(panel.rotation), 0, Math.cos(panel.rotation)];
      const offset = (slot - (group.length - 1) / 2) * zone.width / group.length;
      panel.position = floor
        ? [zone.centre[0] + offset, floorY + panel.height / 2 + panelFrame.border + panelFrame.plinthHeight, zone.centre[2]]
        : [zone.centre[0], zone.centre[1] + floorY - .2, zone.centre[2] + offset];
    });
  }
}

function redistributeCentralWall(layout, floorY) {
  const central = layout.filter(panel => panel.zone.startsWith('central-'));
  if (central.length < 4) return;
  const widest = Math.max(...central.map(panel => panel.width + 2 * panelFrame.border));
  const capacity = entryWallZones.map(zone => Math.max(0, Math.min(2, Math.floor(zone.width / (widest + .12)))));
  const count = Math.min(4, Math.round(central.length * 4 / 9), central.length - 3, capacity[0] + capacity[1]);
  if (!count) return;
  // Select existing wall contributions only: floor/suspended identities and sizes
  // remain untouched, even though the guided tour now includes two extra groups.
  const moved = Array.from({ length: count }, (_, i) => central[Math.floor((i + .5) * central.length / count)]);
  let split = Math.min(capacity[0], Math.ceil(count / 2));
  if (count - split > capacity[1]) split = count - capacity[1];
  entryWallZones.forEach((zone, i) => {
    const group = i ? moved.slice(split) : moved.slice(0, split);
    group.forEach((panel, slot) => {
      panel.zone = zone.id;
      panel.rotation = -Math.PI / 2;
      panel.normal = [-1, 0, 0];
      panel.position = [zone.centre[0], zone.heights[slot % zone.heights.length] + floorY - .2,
        zone.centre[2] + (slot - (group.length - 1) / 2) * zone.width / group.length];
    });
  });
  // Open the remaining central groups rather than leaving gaps in the old grid.
  for (const zone of hangingZones.filter(zone => zone.id.startsWith('central-'))) {
    const kept = central.filter(panel => panel.zone === zone.id);
    // With a small catalogue, wider formats can still need the original grid.
    if (kept.some(panel => panel.width + 2 * panelFrame.border >= zone.width / kept.length)) continue;
    kept.forEach((panel, i) => {
      panel.position[0] = zone.centre[0] + (i - (kept.length - 1) / 2) * zone.width / kept.length;
      panel.position[1] = (kept.length === 1 ? 2.6 : [2.1, 3.2][i % 2]) + floorY - .2;
    });
  }
}

export function hangingTourOrder(layout) {
  const zones = hangingZones.flatMap(zone => zone.id === 'mezzanine-middle'
    ? [zone.id, ...entryWallZones.map(entry => entry.id), upperWallZone.id]
    : zone.id === 'central-west' ? [zone.id, foregroundZone.id] : [zone.id]);
  return zones.flatMap(zone => layout.flatMap((panel, index) => panel.zone === zone ? [index] : []));
}

// Largest remainders keep groups balanced when the public catalogue changes.
function allocate(count) {
  const total = hangingZones.reduce((sum, zone) => sum + zone.weight, 0);
  const amounts = hangingZones.map(zone => Math.floor(count * zone.weight / total));
  const remainders = hangingZones.map((zone, i) => ({ i, fraction: count * zone.weight / total - amounts[i] }));
  remainders.sort((a, b) => b.fraction - a.fraction || a.i - b.i);
  for (let extra = count - amounts.reduce((a, b) => a + b, 0), i = 0; i < extra; i += 1) amounts[remainders[i].i] += 1;
  const floorZones = hangingZones.map((zone, i) => zone.kind === 'floor' ? i : -1).filter(i => i >= 0);
  while (floorZones.reduce((sum, i) => sum + amounts[i], 0) < Math.ceil(count / 3)) {
    const receiver = [...floorZones].sort((a, b) => amounts[a] / hangingZones[a].weight - amounts[b] / hangingZones[b].weight)[0];
    const donor = hangingZones.map((zone, i) => i).filter(i => !floorZones.includes(i) && amounts[i]).sort((a, b) => amounts[b] - amounts[a])[0];
    amounts[receiver] += 1; amounts[donor] -= 1;
  }
  return amounts;
}

export function createHangingLayout(posters, floorY = .2) {
  if (!posters.length) return [];
  const amounts = allocate(posters.length);
  const maxRatio = Math.max(...posters.map(p => p.images.texture.width / p.images.texture.height));
  // Every contribution uses the same height, even for a larger future collection.
  const height = Math.min(1.95, ...hangingZones.flatMap((zone, i) => {
    if (!amounts[i]) return [];
    return [(zone.width / Math.ceil(amounts[i] / zone.rows) - .22) / maxRatio];
  }));
  if (!(height > .1)) throw new Error('Too many posters for the surveyed hanging areas.');
  const result = [];
  hangingZones.forEach((zone, zoneIndex) => {
    const count = amounts[zoneIndex];
    const columns = Math.ceil(count / zone.rows);
    for (let slot = 0; slot < count; slot += 1) {
      const poster = posters[result.length];
      const column = Math.floor(slot / zone.rows);
      const row = slot % zone.rows;
      const suspended = zone.kind === 'suspended';
      const floor = zone.kind === 'floor';
      const x = zone.centre[0] + (zone.direction || 1) * (column - (columns - 1) / 2) * zone.width / columns;
      const y = floor ? .2 + height / 2 + panelFrame.border + panelFrame.plinthHeight : zone.rows === 2 ? (row ? 3.6 : 1.55) + (column % 2 ? .14 : -.14)
        : suspended ? [2.15, 3.55, 2.65][column % 3] : zone.centre[1];
      // A three-panel island needs a shallower stagger so its middle viewpoint
      // remains in front of the neighbouring frames' collision footprints.
      const stagger = columns > 2 ? .35 : .7;
      const z = zone.centre[2] + (floor ? (column % 2 ? stagger : -stagger) * Math.sign(zone.centre[2]) : suspended ? [.35, -.55, .1][column % 3] : 0);
      const rotation = zone.rotation + (floor ? (column % 2 ? -1 : 1) * Math.PI / 4 : suspended ? [-.18, .16, -.12][column % 3] : 0);
      const width = height * poster.images.texture.width / poster.images.texture.height;
      const normal = [Math.sin(rotation), 0, Math.cos(rotation)];
      result.push({ poster, zone: zone.id, kind: zone.kind, position: [x, y + (zone.lift || 0) + floorY - .2, z], rotation, normal, width, height });
    }
  });
  redistributeCentralWall(result, floorY);
  redistributeCorner(result, floorY);
  return result;
}

export function viewingPosition(panel, aspect, floorY = .2, bounds = { x: [-17.5, 17.5], z: [-7.8, 7.8] }) {
  const tangent = Math.tan(68 * Math.PI / 360);
  const distance = Math.max(2.8, 1.3 * Math.max(panel.height, panel.width / aspect) / (2 * tangent));
  const clamp = (value, range) => Math.min(range[1], Math.max(range[0], value));
  return [clamp(panel.position[0] + panel.normal[0] * distance, bounds.x),
    Math.max(floorY + 1.7, panel.position[1] - .65),
    clamp(panel.position[2] + panel.normal[2] * distance, bounds.z)];
}

// Conservative footprints include the floor bases and a visitor clearance.
export function hangingObstacles(layout) {
  return layout.filter(item => item.kind !== 'wall').map(item => {
    const width = item.width + 2 * panelFrame.border;
    const depth = panelFrame.depth;
    const c = Math.abs(Math.cos(item.rotation)), s = Math.abs(Math.sin(item.rotation));
    const x = (width * c + depth * s) / 2 + .12;
    const z = (width * s + depth * c) / 2 + .12;
    return { minX: item.position[0] - x, maxX: item.position[0] + x, minZ: item.position[2] - z, maxZ: item.position[2] + z };
  });
}

export function movementClear(from, to, obstacles) {
  return !obstacles.some(box => {
    let enter = 0, leave = 1;
    for (const [axis, min, max] of [[0, box.minX, box.maxX], [2, box.minZ, box.maxZ]]) {
      const delta = to[axis] - from[axis];
      if (Math.abs(delta) < 1e-9) {
        if (from[axis] < min || from[axis] > max) return false;
      } else {
        let a = (min - from[axis]) / delta, b = (max - from[axis]) / delta;
        if (a > b) [a, b] = [b, a];
        enter = Math.max(enter, a); leave = Math.min(leave, b);
        if (enter > leave) return false;
      }
    }
    return leave > 1e-7 && enter < 1 - 1e-7;
  });
}

// A visibility graph around the panel footprints avoids flying through an island.
export function navigationPath(from, to, obstacles, bounds, eyeY = 1.9) {
  if (movementClear(from, to, obstacles)) return [from, to];
  const points = [from, to];
  for (const box of obstacles) for (const x of [box.minX - .025, box.maxX + .025]) for (const z of [box.minZ - .025, box.maxZ + .025]) {
    const point = [x, eyeY, z];
    if (x >= bounds.x[0] && x <= bounds.x[1] && z >= bounds.z[0] && z <= bounds.z[1] && movementClear(point, point, obstacles)) points.push(point);
  }
  const distances = points.map(() => Infinity), previous = points.map(() => -1), visited = new Set();
  distances[0] = 0;
  while (visited.size < points.length) {
    let at = -1;
    for (let i = 0; i < points.length; i += 1) if (!visited.has(i) && (at < 0 || distances[i] < distances[at])) at = i;
    if (at < 0 || !Number.isFinite(distances[at])) break;
    if (at === 1) {
      const route = [];
      for (let i = 1; i >= 0; i = previous[i]) route.unshift(points[i]);
      return route;
    }
    visited.add(at);
    for (let i = 0; i < points.length; i += 1) {
      if (visited.has(i) || !movementClear(points[at], points[i], obstacles)) continue;
      const distance = distances[at] + Math.hypot(...points[at].map((value, axis) => value - points[i][axis]));
      if (distance < distances[i]) { distances[i] = distance; previous[i] = at; }
    }
  }
  throw new Error('No clear route between exhibition viewpoints');
}
