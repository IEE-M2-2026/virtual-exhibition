import assert from 'node:assert/strict';
import { panelRayDistance, signedFootprintDistance } from './reference_floor_panels.mjs';

export async function checkFloorOcclusion(page) {
  const cases = [];
  const clamp = value => Math.max(0, Math.min(1, value));
  for (const angle of [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2]) {
    const panel = { x: 2, z: -3, angle, width: 1.5, depth: .08, height: 2.25, floorY: .2 };
    const rotate = (x, z) => [Math.cos(angle) * x + Math.sin(angle) * z, -Math.sin(angle) * x + Math.cos(angle) * z];
    const point = (x, z, y = .2) => { const [dx, dz] = rotate(x, z); return [panel.x + dx, y, panel.z + dz]; };
    for (const local of [[0, 0], [.77, 0], [0, .06], [.95, .09], [2, 0], [.75, .04]]) {
      const p = point(...local);
      const d = Math.max(0, signedFootprintDistance([p[0], p[2]], panel));
      const t = clamp(d / .28);
      const expected = 1 - .42 * (1 - t * t * (3 - 2 * t)) ** 2;
      cases.push({ type: 'ao', panel, point: p, ray: [0, 1, 0], normal: [0, 1, 0], roughness: 0, expected });
    }
    for (const [o, d] of [
      [[0, 3], [0, .35, -1]], [[0, 3], [0, .35, 1]],
      [[3, 0], [-1, .35, 0]], [[3, 3], [0, 1, 0]],
      [[0, 3], [0, 3, -1]], [[2, 3], [0, .35, -1]],
      [[3, 3], [-1, .1, 1e-10]], [[0, 0], [0, 1, 0]],
    ]) {
      const p = point(...o), [dx, dz] = rotate(d[0], d[2]);
      const ray = [dx, d[1], dz];
      const hit = panelRayDistance([p[0], p[1] + .002, p[2]], ray, panel);
      cases.push({ type: 'reflection', panel, point: p, ray, normal: [0, 1, 0], roughness: 0, expected: hit === null ? 1 : .1 });
    }
    for (const normal of [[1, 0, 0], [0, -1, 0]]) {
      cases.push({ type: 'ao', panel, point: point(0, .06), ray: [0, 1, 0], normal, roughness: 0, expected: 1 });
      cases.push({ type: 'reflection', panel, point: point(0, 3), ray: [0, .35, -1], normal, roughness: 0, expected: 1 });
    }
    cases.push({ type: 'ao', panel, point: point(0, 0, 3.2), ray: [0, 1, 0], normal: [0, 1, 0], roughness: 0, expected: 1 });
    cases.push({ type: 'reflection', panel, point: point(0, 3, 3.2), ray: [0, .35, -1], normal: [0, 1, 0], roughness: 0, expected: 1 });
  }
  const results = await page.evaluate(async (cases) => {
    const THREE = await import('three');
    const { createGarageMaterial, setGarageFloorPanels, setGarageProbe } = await import('./js/garage-material.js');
    const frame = { border: .05, depth: .08, plinthHeight: .15 };
    const renderer = new THREE.WebGLRenderer();
    renderer.setSize(1, 1);
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.FloatType });
    const scene = new THREE.Scene(), camera = new THREE.Camera();
    const base = createGarageMaterial();
    const placement = p => ({ kind: 'floor', position: [p.x, 1.4, p.z], rotation: p.angle, width: 1.4, height: 2 });
    setGarageFloorPanels(base, [placement(cases[0].panel), { ...placement(cases[0].panel), kind: 'wall' }], frame);
    if (base.defines.GARAGE_FLOOR_PANEL_COUNT !== 1) throw new Error('Non-floor panel included');
    const injected = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    base.onBeforeCompile(injected);
    const begin = injected.fragmentShader.indexOf('varying vec3 vGarageWorldPosition;');
    const end = injected.fragmentShader.indexOf('#include <dithering_pars_fragment>', begin);
    const functions = injected.fragmentShader.slice(begin, end);
    const uniforms = { ...injected.uniforms, point: { value: new THREE.Vector3() }, ray: { value: new THREE.Vector3() },
      surfaceNormal: { value: new THREE.Vector3(0, 1, 0) }, rough: { value: 0 }, mode: { value: 0 } };
    const material = new THREE.ShaderMaterial({ defines: { ...base.defines }, uniforms,
      vertexShader: `uniform vec3 point; uniform vec3 surfaceNormal; varying vec3 vGarageWorldPosition; varying vec3 vGarageWorldNormal;
        void main(){vGarageWorldPosition=point;vGarageWorldNormal=surfaceNormal;gl_Position=vec4(position.xy,0.,1.);}`,
      fragmentShader: `${functions}
        uniform vec3 ray; uniform float rough; uniform int mode;
        void main(){float v=mode==0?garagePanelContactAO():garagePanelReflectionVisibility(normalize(ray),rough);gl_FragColor=vec4(vec3(v),1.);}` });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    plane.frustumCulled = false; scene.add(plane);
    const output = new Float32Array(4);
    const render = (s = scene, c = camera) => {
      renderer.setRenderTarget(target); renderer.render(s, c);
      renderer.readRenderTargetPixels(target, 0, 0, 1, 1, output);
      if (!Array.from(output).every(Number.isFinite)) throw new Error('Non-finite floor shader result');
      return output[0];
    };
    uniforms.garageFloorReflectionHeightFade.value = 0;
    let error = 0;
    for (const test of cases) {
      setGarageFloorPanels(base, [placement(test.panel)], frame);
      uniforms.point.value.fromArray(test.point); uniforms.ray.value.fromArray(test.ray);
      uniforms.surfaceNormal.value.fromArray(test.normal); uniforms.rough.value = test.roughness;
      uniforms.mode.value = test.type === 'ao' ? 0 : 1;
      const actual = render();
      error = Math.max(error, Math.abs(actual - test.expected));
      if (Math.abs(actual - test.expected) > .0002) throw new Error(JSON.stringify({ test, actual }));
    }
    setGarageFloorPanels(base, [placement({ x: 0, z: 0, angle: 0 })], frame);
    uniforms.surfaceNormal.value.set(0, 1, 0); uniforms.mode.value = 0;
    uniforms.point.value.set(0, .2, .18);
    uniforms.garageFloorContactFalloff.value = 1; const linearContact = render();
    uniforms.garageFloorContactFalloff.value = 2; const poweredContact = render();
    uniforms.point.value.set(0, .2, .04); const contactAtBase = render();
    // A rough reflection must soften the boundary without losing the finite top.
    setGarageFloorPanels(base, [placement({ x: 0, z: 0, angle: 0 })], frame);
    uniforms.surfaceNormal.value.set(0, 1, 0); uniforms.mode.value = 1;
    uniforms.point.value.set(.82, .2, 3); uniforms.ray.value.set(0, .35, -1);
    uniforms.rough.value = 0; const sharpMiss = render();
    uniforms.rough.value = .8; const softMiss = render();
    uniforms.point.value.set(.68, .2, 3); uniforms.rough.value = 0; const sharpHit = render();
    uniforms.rough.value = .8; const softHit = render();
    uniforms.point.value.set(0, .2, 3); uniforms.ray.value.set(0, 3, -1); const overTop = render();
    uniforms.garageFloorReflectionHeightFade.value = 1;
    uniforms.point.value.set(0, .2, 3); uniforms.rough.value = 0;
    const heightFadeValues = [];
    for (const height of [.05, 1.125, 2.25]) {
      uniforms.ray.value.set(0, (height - .002) / (3 - .04), -1);
      heightFadeValues.push(render());
    }
    // Clear the list after compilation, checking both array resizing and no-op mode.
    setGarageFloorPanels(base, [], frame);
    material.defines = { ...base.defines }; material.needsUpdate = true;
    uniforms.mode.value = 0; const emptyAO = render();
    uniforms.mode.value = 1; const emptyReflection = render();
    material.dispose(); plane.geometry.dispose(); base.dispose();

    // Exercise the real PBR injection, including the ordering before box projection.
    const pbrScene = new THREE.Scene();
    const pbrCamera = new THREE.PerspectiveCamera(50, 1, .1, 100);
    const pbr = createGarageMaterial();
    const panel = { kind: 'floor', position: [10, 1.4, -2], rotation: 0, width: 1.4, height: 2 };
    setGarageFloorPanels(pbr, [panel], frame);
    const controls = pbr.userData.probeUniforms;
    const background = new THREE.Scene(); background.background = new THREE.Color(1, 1, 1);
    const generator = new THREE.PMREMGenerator(renderer);
    const environment = generator.fromScene(background, 0, .1, 100); generator.dispose();
    setGarageProbe(pbr, environment.texture, { position: [0, 3, 0], box_min: [-20, .2, -10], box_max: [20, 11.4, 10], intensity: 1 });
    const patch = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), pbr);
    patch.rotation.x = -Math.PI / 2; pbrScene.add(patch);
    const aim = (x, y, z) => {
      patch.position.set(x, y, z); patch.updateMatrixWorld(true);
      pbrCamera.position.set(x, y + 3, z + 5); pbrCamera.lookAt(x, y, z); pbrCamera.updateMatrixWorld(true);
    };
    const enabled = value => {
      controls.garageFloorContactStrength.value = value ? .42 : 0;
      controls.garageFloorReflectionStrength.value = value ? .9 : 0;
    };
    aim(10, .2, 0); pbr.metalness = 1; pbr.roughness = .25;
    enabled(false); const reflectionBefore = render(pbrScene, pbrCamera);
    enabled(true); controls.garageFloorContactStrength.value = 0; const reflectionAfter = render(pbrScene, pbrCamera);
    aim(10, .2, -1.9); pbr.metalness = 0; pbr.roughness = 1;
    enabled(false); const contactBefore = render(pbrScene, pbrCamera);
    enabled(true); controls.garageFloorReflectionStrength.value = 0; const contactAfter = render(pbrScene, pbrCamera);
    // Normals, raised surfaces and direct illumination are protected.
    let unchangedError = 0;
    for (const wall of [true, false]) {
      patch.rotation.x = wall ? 0 : -Math.PI / 2; aim(10, wall ? .2 : 3.2, -1.9);
      enabled(false); const before = render(pbrScene, pbrCamera);
      enabled(true); unchangedError = Math.max(unchangedError, Math.abs(render(pbrScene, pbrCamera) - before));
    }
    patch.rotation.x = -Math.PI / 2; aim(10, .2, -1.9);
    pbr.envMap = null; pbr.needsUpdate = true;
    const sun = new THREE.DirectionalLight(0xffffff, 3); sun.position.set(10, 10, 5); sun.target.position.copy(patch.position); pbrScene.add(sun, sun.target);
    enabled(false); const directBefore = render(pbrScene, pbrCamera);
    enabled(true); const directAfter = render(pbrScene, pbrCamera);
    unchangedError = Math.max(unchangedError, Math.abs(directAfter - directBefore));
    patch.geometry.dispose(); pbr.dispose(); environment.dispose(); target.dispose(); renderer.dispose(); renderer.forceContextLoss();
    return { cases: cases.length, error, linearContact, poweredContact, contactAtBase, heightFadeValues, sharpMiss, softMiss, sharpHit, softHit, overTop, emptyAO, emptyReflection,
      reflectionBefore, reflectionAfter, contactBefore, contactAfter, directBefore, directAfter, unchangedError };
  }, cases);
  assert(results.error < .0002);
  assert(results.poweredContact > results.linearContact && Math.abs(results.contactAtBase - .58) < .0001, 'Power falloff fades faster while keeping the base dark');
  assert(results.heightFadeValues[0] < .11 && Math.abs(results.heightFadeValues[1] - .55) < .0001 && results.heightFadeValues[2] > .999, 'Reflection occlusion fades from the base to zero at the top');
  assert(results.sharpMiss > .99 && results.softMiss < .99, 'Roughness softens rays near the silhouette');
  assert(results.sharpHit < .11 && results.softHit > .11, 'The same roughness transition softens the inside edge');
  assert(results.overTop > .99, 'No infinite vertical silhouette above a finite panel');
  assert(results.emptyAO > .999 && results.emptyReflection > .999, 'Empty lists are neutral');
  assert(results.reflectionBefore > .01 && results.reflectionAfter > results.reflectionBefore * .2 && results.reflectionAfter < results.reflectionBefore * .85, 'The physical ray blocks the reflection before parallax correction, with a gentle vertical fade');
  assert(results.contactBefore > .01 && results.contactAfter < results.contactBefore * .9, 'Contact AO reduces indirect illumination');
  assert(results.directBefore > .01 && results.unchangedError < .0001, 'Walls, raised surfaces and direct lighting stay unchanged');
  console.log('Floor occlusion GPU checks:', results);
}
