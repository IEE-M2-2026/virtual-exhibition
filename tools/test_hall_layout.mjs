import assert from 'node:assert/strict';
import { createHangingLayout, viewingPosition, hangingObstacles, movementClear, navigationPath, hangingTourOrder } from '../docs/js/hall-layout.js';

for (const ratio of [.707, 1, 1.5]) for (const count of [0, 1, 7, 16, 29, 31, 32, 40, 60]) {
  const posters = Array.from({ length: count }, (_, i) => ({ id: `public-${i}`, images: { texture: { width: ratio * 1000, height: 1000 } } }));
  const layout = createHangingLayout(posters);
  assert.deepEqual(layout.map(item => item.poster.id), posters.map(item => item.id));
  assert(layout.filter(item => item.kind === 'floor').length >= Math.ceil(count / 3));
  const heights = new Set(layout.map(item => item.height));
  assert(heights.size <= 1, 'All students receive the same image height');
  for (const item of layout) {
    assert(item.position[1] - item.height / 2 > .2, 'No frame touches the floor');
    if (item.kind !== 'wall') assert(Math.abs(item.position[2]) > 3, 'Central circulation remains clear');
    else assert(Math.abs(item.position[0]) > 19 || Math.abs(item.position[2]) > 9, 'Wall frames stay on the perimeter');
    if (item.kind === 'wall' && item.position[2] < -9) assert(item.position[0] < -12.7 || item.position[0] > -5.6, 'Stair bay remains clear');
    if (item.zone.startsWith('mezzanine-')) assert(item.position[1] + item.height / 2 + .05 < 2.9, 'No frame intersects the mezzanine');
    for (const aspect of [.4, .8, 1.8]) {
      const view = viewingPosition(item, aspect);
      assert(view.every(Number.isFinite));
      assert(view[0] >= -17.5 && view[0] <= 17.5 && view[2] >= -7.8 && view[2] <= 7.8);
    }
  }
  // Wall frames within each bay are disjoint, including their 5 cm borders.
  for (let i = 0; i < layout.length; i += 1) for (let j = i + 1; j < layout.length; j += 1) {
    const a = layout[i], b = layout[j];
    if (a.kind !== 'wall' || b.kind !== 'wall' || Math.abs(a.rotation - b.rotation) > .001) continue;
    const horizontal = Math.abs(a.normal[0]) > .9 ? 2 : 0;
    const normal = horizontal === 0 ? 2 : 0;
    if (Math.abs(a.position[normal] - b.position[normal]) > .1) continue;
    const separated = Math.abs(a.position[horizontal] - b.position[horizontal]) > (a.width + b.width) / 2 + .1 || Math.abs(a.position[1] - b.position[1]) > (a.height + b.height) / 2 + .1;
    assert(separated, `Frames overlap: ${a.zone} and ${b.zone}`);
  }
  if ([29, 32].includes(count)) {
    const obstacles = hangingObstacles(layout);
    const order = hangingTourOrder(layout);
    for (const aspect of [.4, .8, 1.8]) for (let i = 0; i < order.length; i += 1) {
      const from = viewingPosition(layout[order[i]], aspect);
      const to = viewingPosition(layout[order[(i + 1) % order.length]], aspect);
      assert(movementClear(from, from, obstacles), `Clear viewpoint for ${count} posters, stop ${i}`);
      assert(navigationPath(from, to, obstacles, { x: [-17.5, 17.5], z: [-7.8, 7.8] }).length >= 2);
    }
  }
}
const students = Array.from({ length: 29 }, (_, i) => ({ id: String(i), images: { texture: { width: 707, height: 1000 } } }));
const current = createHangingLayout(students);
assert.equal(current.filter(item => item.kind === 'suspended').length, 6);
assert.equal(new Set(current.map(item => item.zone)).size, 17);
assert(new Set(current.map(item => item.position[1])).size > 3);
assert.deepEqual(current, createHangingLayout(students), 'Composition stays stable');
assert.equal(current.filter(item => item.kind === 'floor').length, 11);
const obstacles = hangingObstacles(current);
for (const box of obstacles) assert(box.minZ > 2.5 || box.maxZ < -2.5, 'Five metres of central circulation remain clear');
assert.equal(current.filter(item => item.zone.startsWith('central-')).length, 5);
assert.equal(current.filter(item => item.zone.startsWith('entry-wall-')).length, 5);
assert(!current.some(item => item.zone === 'far-wall'), 'Both isolated contributions leave the corner');
const tour = hangingTourOrder(current);
assert.deepEqual([...tour].sort((a,b) => a-b), current.map((_,i) => i), 'Tour visits every contribution exactly once');
const stops = tour.map(index => viewingPosition(current[index], 1.8));
for (let i = 0; i < stops.length; i += 1) {
  assert(movementClear(stops[i], stops[i], obstacles), `Viewpoint ${i} is clear`);
  const path = navigationPath(stops[i], stops[(i + 1) % stops.length], obstacles, { x: [-17.5, 17.5], z: [-7.8, 7.8] });
  for (let j = 1; j < path.length; j += 1) assert(movementClear(path[j - 1], path[j], obstacles), 'A guided transition avoids panels and their bases');
}
console.log('PASS: hanging layout for 0–60 posters, consistent sizes, clear stairs/aisle, no overlapping wall frames, safe viewing positions.');
