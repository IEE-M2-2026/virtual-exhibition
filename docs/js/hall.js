import * as THREE from 'three';
import { createHangingLayout, viewingPosition, hangingObstacles, movementClear, navigationPath, panelFrame, hangingTourOrder } from './hall-layout.js';
import { cubicBoxGeometry } from './entrance.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { HDRCubeTextureLoader } from 'three/addons/loaders/HDRCubeTextureLoader.js';
import { createGarageMaterial, setGarageSurface, setGarageAO, setGarageProbe, setGarageFloorPanels } from './garage-material.js';

const siteRoot = new URL('./', document.baseURI);
const canvas = document.querySelector('#hall-canvas');
const stage = document.querySelector('#hall-stage');
const loading = document.querySelector('#hall-loading');
const loadingLabel = document.querySelector('#hall-loading-label');
const progress = document.querySelector('#hall-progress');
const notice = document.querySelector('#hall-notice');
const select = document.querySelector('#hall-select');
const readLink = document.querySelector('#hall-read');
const title = document.querySelector('#hall-title');
const author = document.querySelector('#hall-author');
const director = document.querySelector('#hall-director');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const keys = new Set();
const garageMeshes = [];
const entranceMeshes = [];
let navigationObstacles = [], entranceMaterial, entranceManifest, entranceSurfaceReady = false;
const panels = [];
const tourOrder = [];
const raycaster = new THREE.Raycaster();
const loader = new GLTFLoader();
const textureLoader = new THREE.TextureLoader();
const direction = new THREE.Vector3();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');

let renderer, scene, camera, garageMaterial, manifest;
let yaw = 0, pitch = 0, transition = null, dirty = true, ready = false, contextLost = false;
let selected = -1, pointer = null, previousTime = 0, loadedParts = 0;
let highTexture = null, highIndex = -1, requestedHigh = -1, highRequest = 0;
let walkCheckTime = 0;
let skyTarget, probeTarget, hdrSkyReady = false, probeReady = false;

function assetURL(asset) {
  const url = new URL(asset.src, siteRoot);
  if (url.origin !== siteRoot.origin || !url.pathname.startsWith(siteRoot.pathname)) throw new Error('Invalid local asset');
  url.searchParams.set('v', asset.sha256.slice(0, 8));
  return url.href;
}

async function fetchJSON(path) {
  const response = await fetch(new URL(path, siteRoot), { cache: 'no-cache' });
  if (!response.ok) throw new Error(`Unable to load ${path}: ${response.status}`);
  return response.json();
}

function fatal(message, error) {
  ready = false;
  stage.dataset.state = 'error';
  loading.hidden = true;
  document.querySelector('#hall-error-message').textContent = message;
  document.querySelector('#hall-error').hidden = false;
  for (const control of document.querySelectorAll('#hall-controls button, #hall-select')) control.disabled = true;
  if (error) console.error('3D hall:', error);
}

function warn(message) {
  notice.textContent = message;
  notice.hidden = false;
}

function configureTexture(texture, color = false, gltf = false) {
  texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.flipY = !gltf;
  texture.wrapS = texture.wrapT = gltf ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return texture;
}

function createLighting() {
  const settings = manifest.lighting;
  scene.background = new THREE.Color(0xb8c7d5);
  scene.fog = new THREE.FogExp2(settings.fog.color, settings.fog.density);
  renderer.toneMappingExposure = settings.exposure;
  scene.add(new THREE.HemisphereLight(settings.ambient.sky, settings.ambient.ground, settings.ambient.intensity));
  const sun = new THREE.DirectionalLight(settings.sun.color, settings.sun.intensity);
  sun.position.fromArray(settings.sun.position);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 18, bottom: -18, near: 0.5, far: 65 });
  sun.shadow.normalBias = 0.035;
  sun.shadow.bias = -0.0002;
  sun.target.position.set(0, 0, 0);
  scene.add(sun, sun.target);
  // Lightweight fallback while the HDR sky and interior capture stream in.
  const environment = new THREE.Scene();
  environment.background = new THREE.Color(0xc6d5e5);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshBasicMaterial({ color: 0x827c72, side: THREE.DoubleSide }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -8;
  environment.add(ground);
  const generator = new THREE.PMREMGenerator(renderer);
  skyTarget = generator.fromScene(environment, 0.04, 0.1, 100);
  scene.environment = skyTarget.texture;
  scene.environmentIntensity = settings.sky.intensity;
  generator.dispose();
  ground.geometry.dispose();
  ground.material.dispose();
}

async function loadHDRSky() {
  const texture = await new HDRLoader().loadAsync(assetURL(manifest.lighting.sky.texture));
  texture.mapping = THREE.EquirectangularReflectionMapping;
  const generator = new THREE.PMREMGenerator(renderer);
  const next = generator.fromEquirectangular(texture);
  generator.dispose();
  scene.background = texture;
  scene.backgroundIntensity = manifest.lighting.sky.intensity;
  scene.environment = next.texture;
  skyTarget.dispose();
  skyTarget = next;
  hdrSkyReady = true;
  dirty = true;
}

async function loadReflectionProbe() {
  const settings = manifest.lighting.probe;
  const cube = await new HDRCubeTextureLoader().loadAsync(settings.faces.map(assetURL));
  const generator = new THREE.PMREMGenerator(renderer);
  probeTarget = generator.fromCubemap(cube);
  generator.dispose();
  cube.dispose();
  for (const face of cube.images) face.dispose();
  setGarageProbe(garageMaterial, probeTarget.texture, settings);
  if (entranceMaterial) setGarageProbe(entranceMaterial, probeTarget.texture, settings);
  probeReady = true;
  dirty = true;
}

async function loadPart(part) {
  const gltf = await loader.loadAsync(assetURL(part));
  gltf.scene.traverse((object) => {
    if (!object.isMesh) return;
    const old = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of old) material.dispose();
    // All five GLBs reference exactly this same material and GPU texture objects.
    object.material = garageMaterial;
    object.castShadow = object.receiveShadow = true;
    garageMeshes.push(object);
  });
  scene.add(gltf.scene);
  loadedParts += 1;
  stage.dataset.loadedParts = String(loadedParts);
  dirty = true;
}

function createPanels(posters) {
  const backingMaterial = new THREE.MeshStandardMaterial({ color: 0x343735, roughness: 0.92 });
  const cableMaterial = new THREE.LineBasicMaterial({ color: 0x626568 });
  const geometry = new THREE.PlaneGeometry(1, 1);
  select.add(new Option('Vue d’ensemble', ''));
  createHangingLayout(posters, manifest.floor_y).forEach((placement, index) => {
    const { poster, width, height } = placement;
    const group = new THREE.Group();
    group.position.fromArray(placement.position);
    group.rotation.y = placement.rotation;
    const plinth = placement.kind === 'floor' ? panelFrame.plinthHeight : 0;
    // One continuous volume: the frame extends down to the floor without a seam.
    const backing = new THREE.Mesh(new THREE.BoxGeometry(width + 2 * panelFrame.border, height + 2 * panelFrame.border + plinth, panelFrame.depth), backingMaterial);
    backing.position.y = -plinth / 2;
    backing.castShadow = backing.receiveShadow = true;
    backing.name = `poster-backing-${index}`;
    backing.userData.posterIndex = index;
    const material = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    const image = new THREE.Mesh(geometry, material);
    image.scale.set(width, height, 1);
    image.position.z = panelFrame.depth / 2 + .005;
    image.userData.posterIndex = index;
    image.name = `poster-${index}`;
    group.add(backing, image);
    scene.add(group);
    if (placement.kind === 'suspended') {
      // Roof parts are already present when the early visit opens.
      group.updateMatrixWorld(true);
      for (const x of [-width * .34, width * .34]) {
        const bottom = new THREE.Vector3(x, height / 2 + .05, -.025);
        const world = group.localToWorld(bottom.clone());
        const roof = new THREE.Raycaster(world, new THREE.Vector3(0, 1, 0), .05, 12).intersectObjects(garageMeshes, false)[0];
        if (!roof) continue;
        const top = group.worldToLocal(roof.point.clone());
        const cable = new THREE.Line(new THREE.BufferGeometry().setFromPoints([bottom, top]), cableMaterial);
        group.add(cable);
      }
    }
    const normal = new THREE.Vector3(...placement.normal);
    panels.push({ poster, image, material, group, normal, placement, thumbnail: null });
  });
  tourOrder.push(...hangingTourOrder(panels.map(panel => panel.placement)));
  tourOrder.forEach((index, position) => {
    select.add(new Option(`${position + 1}. ${panels[index].poster.metadata.title || 'Affiche sans titre'}`, String(index)));
  });
  navigationObstacles = hangingObstacles(panels.map(panel => panel.placement));
  setGarageFloorPanels(garageMaterial, panels.map(panel => panel.placement), panelFrame);
}

async function loadThumbnails() {
  // Small batches keep the scene usable on slower connections.
  let failed = false;
  for (let offset = 0; offset < panels.length; offset += 3) {
    await Promise.all(panels.slice(offset, offset + 3).map(async (panel) => {
      try {
        panel.thumbnail = configureTexture(await textureLoader.loadAsync(assetURL(panel.poster.images.thumbnail)), true);
        if (panels[highIndex] !== panel) panel.material.map = panel.thumbnail;
        panel.material.needsUpdate = true;
        dirty = true;
      } catch { failed = true; panel.material.color.set(0x777b75); }
    }));
  }
  return failed;
}

async function upgradePoster(index) {
  if (index === requestedHigh) return;
  requestedHigh = index;
  const request = ++highRequest;
  if (index < 0) {
    if (highIndex >= 0) {
      panels[highIndex].material.map = panels[highIndex].thumbnail;
      panels[highIndex].material.needsUpdate = true;
    }
    highTexture?.dispose();
    highTexture = null;
    highIndex = -1;
    dirty = true;
    return;
  }
  try {
    const texture = configureTexture(await textureLoader.loadAsync(assetURL(panels[index].poster.images.texture)), true);
    if (request !== highRequest) { texture.dispose(); return; }
    if (highIndex >= 0 && highIndex !== index) {
      panels[highIndex].material.map = panels[highIndex].thumbnail;
      panels[highIndex].material.needsUpdate = true;
    }
    highTexture?.dispose();
    highTexture = texture;
    highIndex = index;
    panels[index].material.map = texture;
    panels[index].material.needsUpdate = true;
    dirty = true;
  } catch { warn('Une affiche reste en aperçu. Sa version à plat est accessible avec « Lire l’affiche ».'); }
}

function orientation(position, target) {
  const vector = new THREE.Vector3().subVectors(target, position).normalize();
  return { yaw: Math.atan2(-vector.x, -vector.z), pitch: Math.asin(vector.y) };
}

function moveTo(position, target, immediate = false) {
  const angles = orientation(position, target);
  const endYaw = yaw + THREE.MathUtils.euclideanModulo(angles.yaw - yaw + Math.PI, Math.PI * 2) - Math.PI;
  keys.clear();
  if (immediate || reducedMotion.matches) {
    camera.position.copy(position);
    yaw = endYaw;
    pitch = angles.pitch;
    transition = null;
  } else {
    const route = navigationPath(camera.position.toArray(), position.toArray(), navigationObstacles, manifest.walk_bounds, manifest.floor_y + 1.7).map(point => new THREE.Vector3(...point));
    const lengths = route.slice(1).map((point, index) => point.distanceTo(route[index]));
    const length = lengths.reduce((sum, value) => sum + value, 0);
    transition = { start: performance.now(), route, lengths, length, duration: Math.min(2400, Math.max(850, length * 95)), fromYaw: yaw, toYaw: endYaw, fromPitch: pitch, toPitch: angles.pitch };
  }
  dirty = true;
}

function goToPoster(index, updateHash = true) {
  if (!ready) return;
  selected = index;
  if (index < 0) {
    moveTo(new THREE.Vector3(...manifest.overview.position), new THREE.Vector3(...manifest.overview.target));
    select.value = '';
    title.textContent = 'Le garage';
    author.hidden = true;
    director.hidden = true;
    readLink.hidden = true;
    document.querySelector('#hall-position').textContent = `${panels.length} affiches`;
    upgradePoster(-1);
    if (updateHash) history.replaceState(null, '', `${location.pathname}${location.search}`);
  } else {
    const panel = panels[index];
    const position = new THREE.Vector3(...viewingPosition(panel.placement, camera.aspect, manifest.floor_y, manifest.walk_bounds));
    moveTo(position, panel.group.position.clone());
    select.value = String(index);
    title.textContent = panel.poster.metadata.title || 'Affiche sans titre';
    author.textContent = panel.poster.metadata.author || '';
    author.hidden = !panel.poster.metadata.author;
    director.textContent = panel.poster.metadata.director ? `Mise en scène de ${panel.poster.metadata.director}` : '';
    director.hidden = !panel.poster.metadata.director;
    readLink.href = `./index.html#poster=${encodeURIComponent(panel.poster.id)}`;
    readLink.hidden = false;
    document.querySelector('#hall-position').textContent = `${tourOrder.indexOf(index) + 1} / ${panels.length}`;
    upgradePoster(index);
    if (updateHash) history.replaceState(null, '', `#poster=${encodeURIComponent(panel.poster.id)}`);
  }
}

function stepPoster(step) {
  if (!tourOrder.length) return;
  const current = tourOrder.indexOf(selected);
  const next = current < 0 ? (step > 0 ? 0 : tourOrder.length - 1)
    : (current + step + tourOrder.length) % tourOrder.length;
  goToPoster(tourOrder[next]);
}

function syncHash() {
  let id;
  try { id = decodeURIComponent(location.hash.replace(/^#poster=/, '')); } catch { id = ''; }
  const index = panels.findIndex((panel) => panel.poster.id === id);
  goToPoster(index, false);
}


function walk(forward, sideways, eyeY = manifest.floor_y + 1.7) {
  transition = null;
  camera.position.y = eyeY;
  const from = camera.position.toArray();
  const to = [THREE.MathUtils.clamp(from[0] - Math.sin(yaw) * forward + Math.cos(yaw) * sideways, ...manifest.walk_bounds.x), from[1],
    THREE.MathUtils.clamp(from[2] - Math.cos(yaw) * forward - Math.sin(yaw) * sideways, ...manifest.walk_bounds.z)];
  if (movementClear(from, to, navigationObstacles)) camera.position.fromArray(to);
  else {
    const slide = [to[0], from[1], from[2]];
    if (movementClear(from, slide, navigationObstacles)) camera.position.fromArray(slide);
    const next = [camera.position.x, from[1], to[2]];
    if (movementClear(camera.position.toArray(), next, navigationObstacles)) camera.position.fromArray(next);
  }
  dirty = true;
}

function bindControls() {
  const movementKeys = new Set(['w', 'a', 's', 'd', 'z', 'q', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
  canvas.addEventListener('keydown', (event) => {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (ready && movementKeys.has(key)) { event.preventDefault(); keys.add(key); }
  });
  window.addEventListener('keyup', (event) => keys.delete(event.key.length === 1 ? event.key.toLowerCase() : event.key));
  canvas.addEventListener('blur', () => keys.clear());
  window.addEventListener('blur', () => { keys.clear(); pointer = null; });
  canvas.addEventListener('pointerdown', (event) => {
    if (!ready || !event.isPrimary || event.button !== 0) return;
    canvas.focus({ preventScroll: true });
    transition = null;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, moved: false };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!pointer || pointer.id !== event.pointerId) return;
    // Grab the scene: visible landmarks follow the hand/finger on both axes.
    yaw += (event.clientX - pointer.x) * 0.003;
    pitch = THREE.MathUtils.clamp(pitch + (event.clientY - pointer.y) * 0.003, -0.8, 0.9);
    pointer.moved ||= Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) > 6;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    dirty = true;
  });
  canvas.addEventListener('pointerup', (event) => {
    if (!pointer || pointer.id !== event.pointerId) return;
    if (!pointer.moved) {
      const rect = canvas.getBoundingClientRect();
      raycaster.setFromCamera(new THREE.Vector2((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1), camera);
      const first = raycaster.intersectObjects([...garageMeshes, ...entranceMeshes, ...panels.flatMap(panel => panel.group.children.filter(child => child.isMesh))], false)[0];
      if (first?.object.userData.posterIndex !== undefined) goToPoster(first.object.userData.posterIndex);
    }
    pointer = null;
  });
  canvas.addEventListener('pointercancel', () => { pointer = null; });
  canvas.addEventListener('wheel', (event) => {
    if (!ready) return;
    event.preventDefault();
    walk(THREE.MathUtils.clamp(-event.deltaY * 0.006, -1.5, 1.5), 0, camera.position.y);
  }, { passive: false });
  document.querySelector('#hall-overview').addEventListener('click', () => goToPoster(-1));
  document.querySelector('#hall-next').addEventListener('click', () => stepPoster(1));
  document.querySelector('#hall-previous').addEventListener('click', () => stepPoster(-1));
  select.addEventListener('change', () => goToPoster(select.value === '' ? -1 : Number(select.value)));
  window.addEventListener('hashchange', syncHash);
  if (matchMedia('(pointer: coarse)').matches) document.querySelector('#hall-help').textContent = 'Glisser pour regarder · Utiliser les flèches ou la liste pour passer d’une affiche à l’autre';
}

function tick(time) {
  if (contextLost || document.hidden) { previousTime = time; return; }
  const delta = Math.min((time - previousTime) / 1000 || 0, 0.05);
  previousTime = time;
  if (transition) {
    const amount = Math.min(1, (time - transition.start) / transition.duration);
    const eased = amount * amount * (3 - 2 * amount);
    let distance = eased * transition.length;
    let segment = 0;
    while (segment < transition.lengths.length - 1 && distance > transition.lengths[segment]) distance -= transition.lengths[segment++];
    camera.position.lerpVectors(transition.route[segment], transition.route[segment + 1], transition.lengths[segment] ? Math.min(1, distance / transition.lengths[segment]) : 1);
    yaw = THREE.MathUtils.lerp(transition.fromYaw, transition.toYaw, eased);
    pitch = THREE.MathUtils.lerp(transition.fromPitch, transition.toPitch, eased);
    if (amount === 1) transition = null;
    dirty = true;
  }
  if (ready && keys.size) {
    const forward = Number(keys.has('w') || keys.has('z') || keys.has('ArrowUp')) - Number(keys.has('s') || keys.has('ArrowDown'));
    const sideways = Number(keys.has('d') || keys.has('ArrowRight')) - Number(keys.has('a') || keys.has('q') || keys.has('ArrowLeft'));
    const scale = 3.2 * delta / Math.max(1, Math.hypot(forward, sideways));
    walk(forward * scale, sideways * scale);
  }
  if (dirty) {
    camera.quaternion.setFromEuler(euler.set(pitch, yaw, 0, 'YXZ'));
    renderer.render(scene, camera);
    dirty = false;
  }
  // Also refine an artwork approached by walking, without loading every large image.
  if (ready && !transition && time - walkCheckTime > 600) {
    walkCheckTime = time;
    camera.getWorldDirection(direction);
    let nearest = -1, distance = 7;
    panels.forEach((panel, index) => {
      const vector = panel.group.position.clone().sub(camera.position);
      const length = vector.length();
      if (length < distance && vector.normalize().dot(direction) > 0.7) { nearest = index; distance = length; }
    });
    if (nearest >= 0) upgradePoster(nearest);
  }
}

async function start() {
  stage.dataset.state = 'loading';
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(68, 1, 0.08, 120);
  const resize = new ResizeObserver(() => {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    if (ready && selected >= 0) {
      const panel = panels[selected];
      moveTo(new THREE.Vector3(...viewingPosition(panel.placement, camera.aspect, manifest.floor_y, manifest.walk_bounds)), panel.group.position.clone(), true);
    }
    dirty = true;
  });
  resize.observe(canvas);
  renderer.setAnimationLoop(tick);
  const [garage, catalog, entrance] = await Promise.all([fetchJSON('./models/garage/manifest.json'), fetchJSON('./data/posters.json'), fetchJSON('./models/entrance/manifest.json')]);
  if (garage.schema_version !== 2 || catalog.schema_version !== 2) throw new Error('Unsupported manifest');
  manifest = garage;
  entranceManifest = entrance;
  createLighting();
  entranceMaterial = createGarageMaterial(manifest.lighting);
  entranceMaterial.color.set(0x727d6a);
  const door = new THREE.Mesh(cubicBoxGeometry(entrance.size, entrance.tile_metres), entranceMaterial);
  door.name = 'Entrance block';
  door.position.fromArray(entrance.position);
  door.castShadow = door.receiveShadow = true;
  scene.add(door);
  entranceMeshes.push(door);
  moveTo(new THREE.Vector3(...manifest.overview.position), new THREE.Vector3(...manifest.overview.target), true);
  garageMaterial = createGarageMaterial(manifest.lighting);
  loadingLabel.textContent = 'Ouverture du garage…';
  const initial = manifest.parts.filter((part) => manifest.initial_parts.includes(part.id));
  let initialCompleted = 0;
  const initialProgress = () => { progress.value = ++initialCompleted / (initial.length + 1); };
  await Promise.all([
    textureLoader.loadAsync(assetURL(manifest.textures.albedo)).then((texture) => {
      garageMaterial.map = configureTexture(texture, true, true);
      garageMaterial.needsUpdate = true;
      dirty = true;
      initialProgress();
    }),
    ...initial.map((part) => loadPart(part).then(initialProgress)),
  ]);
  createPanels(catalog.posters);
  bindControls();
  ready = true;
  stage.dataset.state = 'ready';
  loading.hidden = true;
  for (const control of document.querySelectorAll('#hall-controls button, #hall-select')) control.disabled = false;
  if (!panels.length) {
    select.disabled = true;
    document.querySelector('#hall-previous').disabled = true;
    document.querySelector('#hall-next').disabled = true;
  }
  syncHash();
  notice.hidden = false;
  notice.textContent = 'Vous pouvez commencer la visite. Les détails du lieu arrivent…';
  const remaining = manifest.parts.filter((part) => manifest.remaining_parts.includes(part.id));
  const results = await Promise.allSettled([
    Promise.all([
      textureLoader.loadAsync(assetURL(entrance.textures.albedo)),
      textureLoader.loadAsync(assetURL(entrance.textures.normal)),
      textureLoader.loadAsync(assetURL(entrance.textures.surface)),
    ]).then(([albedo, normal, surface]) => {
      entranceMaterial.color.set(0xffffff);
      for (const texture of [albedo, normal, surface]) {
        configureTexture(texture, texture === albedo);
        texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      }
      entranceMaterial.map = albedo;
      entranceMaterial.normalMap = normal;
      setGarageSurface(entranceMaterial, surface);
      entranceMaterial.aoMap = surface;
      entranceMaterial.needsUpdate = true;
      entranceSurfaceReady = true;
      dirty = true;
    }),
    loadHDRSky(),
    loadReflectionProbe(),
    ...remaining.map(loadPart),
    textureLoader.loadAsync(assetURL(manifest.textures.normal)).then((texture) => {
      garageMaterial.normalMap = configureTexture(texture, false, true);
      garageMaterial.normalScale.set(0.6, 0.6);
      garageMaterial.needsUpdate = true;
      dirty = true;
    }),
    textureLoader.loadAsync(assetURL(manifest.textures.surface)).then((texture) => {
      const shared = configureTexture(texture, false, true);
      setGarageSurface(garageMaterial, shared);
      dirty = true;
    }),
    textureLoader.loadAsync(assetURL(manifest.textures.ao)).then((texture) => {
      setGarageAO(garageMaterial, configureTexture(texture, false, true));
      dirty = true;
    }),
    loadThumbnails().then((failed) => { if (failed) throw new Error('Poster thumbnail unavailable'); }),
  ]);
  if (results.some((result) => result.status === 'rejected')) {
    warn('La visite est ouverte, mais certains détails n’ont pas pu être chargés. Rechargez la page pour réessayer.');
    stage.dataset.state = 'partial';
  } else {
    notice.hidden = true;
    stage.dataset.state = 'complete';
  }
  progress.value = 1;
}

// Geometric visibility check; invoked by diagnostics only, never on every frame.
function selectedVisibility() {
  if (selected < 0 || !camera) return null;
  scene.updateMatrixWorld(true);
  const view = camera.clone();
  view.quaternion.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
  view.updateMatrixWorld(true);
  const blockers = [...garageMeshes, ...entranceMeshes, ...panels.flatMap((panel, index) => index === selected ? [] : panel.group.children.filter(child => child.isMesh))];
  let blockedSamples = 0, insideFrame = true, firstBlock = null;
  for (const x of [-.49, 0, .49]) for (const y of [-.49, 0, .49]) {
    const point = panels[selected].image.localToWorld(new THREE.Vector3(x, y, 0));
    const projected = point.clone().project(view);
    insideFrame &&= Math.abs(projected.x) < .96 && Math.abs(projected.y) < .96 && Math.abs(projected.z) < 1;
    const ray = point.clone().sub(view.position);
    const distance = ray.length();
    const hits = new THREE.Raycaster(view.position, ray.normalize(), .08, distance - .03).intersectObjects(blockers, false);
    if (hits.length) { blockedSamples += 1; firstBlock ||= { mesh: hits[0].object.name, point: hits[0].point.toArray() }; }
  }
  return { insideFrame, blockedSamples, firstBlock };
}

// Read-only diagnostics for asset-sharing and rendering checks during development.
export function getDiagnostics() {
  return {
    state: stage.dataset.state, parts: loadedParts, posters: panels.length,
    entrance: { surfaceReady: entranceSurfaceReady, position: entranceManifest?.position, size: entranceManifest?.size, tileMetres: entranceManifest?.tile_metres,
      openingBlocked: entranceMeshes.length > 0 && new THREE.Raycaster(new THREE.Vector3(0, 2, 0), new THREE.Vector3(-1, 0, 0), .08, 22).intersectObjects([...garageMeshes, ...entranceMeshes], false)[0]?.object === entranceMeshes[0] },
    garageMaterials: new Set(garageMeshes.map((mesh) => mesh.material)).size,
    sharedSurface: Boolean(garageMaterial?.roughnessMap && garageMaterial.roughnessMap === garageMaterial.metalnessMap),
    aoChannel: garageMaterial?.aoMap?.channel,
    aoMeshes: garageMeshes.filter((mesh) => mesh.geometry.hasAttribute('uv1') && mesh.material.aoMap === garageMaterial.aoMap).length,
    hdrSky: hdrSkyReady, boxProjectedProbe: probeReady && garageMaterial?.defines?.GARAGE_BOX_PROJECTION === 1,
    sunIntensity: manifest?.lighting.sun.intensity, fogDensity: scene?.fog?.density,
    probeIntensity: garageMaterial?.envMapIntensity,
    roughnessContrast: garageMaterial?.userData.probeUniforms.garageRoughnessContrast.value,
    floorPanelOccluders: garageMaterial?.defines?.GARAGE_FLOOR_PANEL_COUNT || 0,
    highResolutionPosterTextures: highTexture ? 1 : 0,
    selected, camera: camera?.position.toArray(), triangles: renderer?.info.render.triangles,
    viewAngles: { yaw, pitch },
    transitionActive: Boolean(transition), visibility: selectedVisibility(),
    hanging: panels.map(panel => ({ id: panel.poster.id, zone: panel.placement.zone, kind: panel.placement.kind,
      position: panel.group.position.toArray(), rotation: panel.group.rotation.y,
      width: panel.placement.width, height: panel.placement.height,
      view: viewingPosition(panel.placement, camera.aspect, manifest.floor_y, manifest.walk_bounds) })),
    drawCalls: renderer?.info.render.calls, gpuTextures: renderer?.info.memory.textures,
  };
}

document.querySelector('#hall-retry').addEventListener('click', () => location.reload());
canvas.addEventListener('webglcontextlost', (event) => {
  event.preventDefault();
  contextLost = true;
  fatal('La visite 3D a été interrompue. Réessayez ou retrouvez les affiches en 2D.');
});
document.addEventListener('visibilitychange', () => { keys.clear(); dirty = true; });
start().catch((error) => fatal('La halle 3D n’a pas pu s’ouvrir. Réessayez ou consultez les affiches en 2D.', error));
