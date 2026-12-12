import * as THREE from 'three';

export function createFloorPanelUniforms() {
  return {
    garageFloorPanels: { value: [] }, // (world X, world Z, Y rotation)
    garageFloorPanelSizes: { value: [] }, // (half width, half depth, full height)
    garageFloorPanelRotations: { value: [] }, // precomputed cos/sin, shared by both effects
    garageFloorContactRadius: { value: .28 },
    garageFloorContactStrength: { value: .42 },
    garageFloorContactFalloff: { value: 2 },
    garageFloorReflectionStrength: { value: .9 },
    garageFloorReflectionHeightFade: { value: 1 },
    garageFloorReflectionSoftness: { value: .12 },
  };
}

export function setFloorPanels(material, placements, frame) {
  const panels = placements.filter(panel => panel.kind === 'floor');
  const uniforms = material.userData.probeUniforms;
  uniforms.garageFloorPanels.value = panels.map(panel => new THREE.Vector3(panel.position[0], panel.position[2], panel.rotation));
  uniforms.garageFloorPanelSizes.value = panels.map(panel => new THREE.Vector3(
    panel.width / 2 + frame.border, frame.depth / 2,
    panel.height + 2 * frame.border + frame.plinthHeight));
  uniforms.garageFloorPanelRotations.value = panels.map(panel => new THREE.Vector2(Math.cos(panel.rotation), Math.sin(panel.rotation)));
  const count = panels.length;
  if ((material.defines?.GARAGE_FLOOR_PANEL_COUNT || 0) !== count) {
    material.defines = { ...material.defines, GARAGE_FLOOR_PANEL_COUNT: count };
    material.needsUpdate = true;
  }
}

export const floorPanelGLSL = /* glsl */`
#ifndef GARAGE_FLOOR_PANEL_COUNT
  #define GARAGE_FLOOR_PANEL_COUNT 0
#endif
#if GARAGE_FLOOR_PANEL_COUNT > 0
  uniform vec3 garageFloorPanels[GARAGE_FLOOR_PANEL_COUNT];
  uniform vec3 garageFloorPanelSizes[GARAGE_FLOOR_PANEL_COUNT];
  uniform vec2 garageFloorPanelRotations[GARAGE_FLOOR_PANEL_COUNT];
#endif
uniform float garageFloorContactRadius;
uniform float garageFloorContactStrength;
uniform float garageFloorContactFalloff;
uniform float garageFloorReflectionStrength;
uniform float garageFloorReflectionHeightFade;
uniform float garageFloorReflectionSoftness;

// Inverse of Three's Y rotation, in the horizontal XZ plane.
vec2 garagePanelLocal(vec2 point, vec2 cs) {
  return vec2(cs.x * point.x - cs.y * point.y, cs.y * point.x + cs.x * point.y);
}
float garageRectangleDistance(vec2 point, vec2 halfSize) {
  vec2 q = abs(point) - halfSize;
  return length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0);
}
float garagePanelContactAO() {
#if GARAGE_FLOOR_PANEL_COUNT > 0
  float mask = garageGroundMask(normalize(vGarageWorldNormal));
  if (mask < .001 || garageFloorContactStrength <= 0.0) return 1.0;
  float distance = 1e6;
  for (int i = 0; i < GARAGE_FLOOR_PANEL_COUNT; i++) {
    vec2 delta = vGarageWorldPosition.xz - garageFloorPanels[i].xy;
    vec2 size = garageFloorPanelSizes[i].xy;
    float reach = length(size) + garageFloorContactRadius;
    if (dot(delta, delta) > reach * reach) continue;
    vec2 point = garagePanelLocal(delta, garageFloorPanelRotations[i]);
    distance = min(distance, garageRectangleDistance(point, size));
  }
  float contact = 1.0 - smoothstep(0.0, max(.001, garageFloorContactRadius), max(0.0, distance));
  contact = pow(contact, max(.01, garageFloorContactFalloff));
  return 1.0 - mask * clamp(garageFloorContactStrength, 0.0, 1.0) * contact;
#else
  return 1.0;
#endif
}

// Project the ray onto the near vertical faces of the finite volume. A signed
// rectangle distance gives a soft boundary for the prefiltered reflection lobe.
float garagePanelFaceCoverage(vec2 point, vec2 halfSize, float t, float roughness) {
  float d = garageRectangleDistance(point, halfSize);
  float soft = .006 + min(.35, roughness * roughness * t * max(0.0, garageFloorReflectionSoftness));
  return 1.0 - smoothstep(-soft, soft, d);
}
float garagePanelHeightWeight(float height, float panelHeight) {
  float fade = 1.0 - smoothstep(0.0, panelHeight, max(0.0, height));
  return mix(1.0, fade, clamp(garageFloorReflectionHeightFade, 0.0, 1.0));
}
float garagePanelRayCoverage(vec3 origin, vec3 ray, vec3 size, float roughness) {
  // The reflecting floor is at the bottom of every grounded panel.
  if (abs(origin.x) <= size.x && abs(origin.z) <= size.y) return garagePanelHeightWeight(origin.y, size.z);
  float coverage = 0.0;
  if (abs(ray.z) > .00001 && origin.z * ray.z < 0.0) {
    float t = (sign(origin.z) * size.y - origin.z) / ray.z;
    if (t > .001) {
      vec3 hit = origin + t * ray;
      coverage = garagePanelFaceCoverage(vec2(hit.x, hit.y - size.z * .5), vec2(size.x, size.z * .5), t, roughness)
        * garagePanelHeightWeight(hit.y, size.z);
    }
  }
  if (abs(ray.x) > .00001 && origin.x * ray.x < 0.0) {
    float t = (sign(origin.x) * size.x - origin.x) / ray.x;
    if (t > .001) {
      vec3 hit = origin + t * ray;
      coverage = max(coverage, garagePanelFaceCoverage(vec2(hit.z, hit.y - size.z * .5), vec2(size.y, size.z * .5), t, roughness)
        * garagePanelHeightWeight(hit.y, size.z));
    }
  }
  return coverage;
}
float garagePanelReflectionVisibility(vec3 direction, float roughness) {
#if GARAGE_FLOOR_PANEL_COUNT > 0
  float mask = garageGroundMask(normalize(vGarageWorldNormal));
  if (mask < .001 || garageFloorReflectionStrength <= 0.0 || direction.y <= .00001) return 1.0;
  vec3 ray = normalize(direction);
  float coverage = 0.0;
  for (int i = 0; i < GARAGE_FLOOR_PANEL_COUNT; i++) {
    vec2 cs = garageFloorPanelRotations[i];
    vec2 point = garagePanelLocal(vGarageWorldPosition.xz - garageFloorPanels[i].xy, cs);
    vec2 horizontalRay = garagePanelLocal(ray.xz, cs);
    vec3 localOrigin = vec3(point.x, vGarageWorldPosition.y - garageFloorHeight + .002, point.y);
    vec3 localRay = vec3(horizontalRay.x, ray.y, horizontalRay.y);
    coverage = max(coverage, garagePanelRayCoverage(localOrigin, localRay, garageFloorPanelSizes[i], roughness));
  }
  return 1.0 - mask * clamp(garageFloorReflectionStrength, 0.0, 1.0) * coverage;
#else
  return 1.0;
#endif
}
`;
