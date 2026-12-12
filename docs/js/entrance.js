import * as THREE from 'three';

// A metric box projection: each of the six faces uses the same tile scale.
export function cubicBoxGeometry(size, tileMetres) {
  const [x, y, z] = size;
  if (![x, y, z, tileMetres].every(value => Number.isFinite(value) && value > 0)) throw new Error('Invalid cubic mapping dimensions');
  const geometry = new THREE.BoxGeometry(x, y, z);
  const spans = [[z, y], [z, y], [x, z], [x, z], [x, y], [x, y]];
  const uv = geometry.attributes.uv;
  geometry.groups.forEach((group, face) => {
    const vertices = new Set(Array.from(geometry.index.array.slice(group.start, group.start + group.count)));
    for (const vertex of vertices) uv.setXY(vertex, uv.getX(vertex) * spans[face][0] / tileMetres, uv.getY(vertex) * spans[face][1] / tileMetres);
  });
  uv.needsUpdate = true;
  geometry.setAttribute('uv1', uv.clone());
  return geometry;
}
