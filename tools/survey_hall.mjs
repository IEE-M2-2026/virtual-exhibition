// Inspect the real runtime scene through browser-only instrumentation.
// This helper never modifies the published application or its architectural assets.
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../docs');
const output = process.argv[2] ? resolve(process.argv[2]) : await mkdtemp(join(tmpdir(), 'hall-survey-'));
await mkdir(output, { recursive: true });
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
  try {
    const path = resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
    if (!path.startsWith(root + sep)) throw new Error('Invalid path');
    const bytes = await readFile(path);
    res.writeHead(200, { 'Content-Type': mime[extname(path)] || 'application/octet-stream' }).end(bytes);
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const url = `http://127.0.0.1:${server.address().port}/halle.html`;
const instrument = `
globalThis.__hallSurvey = {
 view(options) {
  transition = null; keys.clear();
  const aspect = canvas.clientWidth / canvas.clientHeight;
  if (options.span) {
   camera = new THREE.OrthographicCamera(-options.span*aspect/2, options.span*aspect/2, options.span/2, -options.span/2, .08, 120);
  } else { camera = new THREE.PerspectiveCamera(68, aspect, .08, 120); }
  camera.aspect = aspect;
  camera.position.fromArray(options.position);
  const angles = orientation(camera.position, new THREE.Vector3(...options.target));
  yaw = angles.yaw; pitch = angles.pitch;
  renderer.clippingPlanes = options.slice ? [new THREE.Plane(new THREE.Vector3(0,-1,0), options.slice)] : [];
  panels.forEach(panel => { panel.group.visible = !options.empty; });
  dirty = true;
 },
 effects(enabled) {
  const u = garageMaterial.userData.probeUniforms;
  u.garageFloorContactStrength.value = enabled ? .42 : 0;
  u.garageFloorReflectionStrength.value = enabled ? .9 : 0;
  dirty = true;
 },
 timing() {
  const gl = renderer.getContext();
  const pixel=new Uint8Array(4);
  const sync=()=>gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
  renderer.render(scene,camera);sync();
  const times=[];
  for(let i=0;i<3;i++) {
   const start=performance.now();renderer.render(scene,camera);sync();times.push(performance.now()-start);
  }
  times.sort((a,b)=>a-b);
  const debug=gl.getExtension('WEBGL_debug_renderer_info');
  return { medianMs:times[1], pixels:[canvas.width,canvas.height], samples:times,
    driver:debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER), pixel:Array.from(pixel) };
 },
 scan() {
  scene.updateMatrixWorld(true);
  const hits = [];
  for (const sign of [-1,1]) for (let x=-18; x<=18; x+=.5) for(let y=.7; y<7.5; y+=.5) {
   const ray = new THREE.Raycaster(new THREE.Vector3(x,y,0),new THREE.Vector3(0,0,sign),0,13);
   const hit=ray.intersectObjects(garageMeshes,false)[0];
   if(hit) hits.push({side:sign,origin:[x,y,0],point:hit.point.toArray(),normal:hit.face.normal.clone().transformDirection(hit.object.matrixWorld).toArray(),mesh:hit.object.name});
  }
  const endHits=[];
  for(const sign of [-1,1])for(let z=-9;z<=9;z+=.25)for(let y=.45;y<=6.5;y+=.25){
   const ray=new THREE.Raycaster(new THREE.Vector3(0,y,z),new THREE.Vector3(sign,0,0),0,22);
   const hit=ray.intersectObjects(garageMeshes,false)[0];
   endHits.push({side:sign,origin:[0,y,z],point:hit?.point.toArray()||null,mesh:hit?.object.name||null});
  }
  return { hits, endHits, meshes:garageMeshes.map(mesh=>({name:mesh.name,bounds:new THREE.Box3().setFromObject(mesh).toArray?.() || {min:new THREE.Box3().setFromObject(mesh).min.toArray(),max:new THREE.Box3().setFromObject(mesh).max.toArray()}})) };
 }
};`;
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, reducedMotion: 'reduce' });
  const source = await readFile(join(root, 'js/hall.js'), 'utf8');
  await page.route('**/js/hall.js*', route => route.fulfill({ contentType: 'text/javascript', body: source + instrument }));
  await page.goto(url);
  await expect(page.locator('#hall-stage')).toHaveAttribute('data-state', 'complete', { timeout: 60000 });
  const effectsOnly = process.argv.includes('--floor-effects');
  if (!effectsOnly) {
    const scan = await page.evaluate(() => globalThis.__hallSurvey.scan());
    await writeFile(join(output, 'surfaces.json'), JSON.stringify(scan, null, 2));
  }
  const views = [
    { name: 'entrance', position: [16,2.1,0], target: [-8,2,0] },
    { name: 'entrance-close', position: [-14,2.6,4], target: [-20.1,2.3,0] },
    { name: 'solid-wall-hanging', position: [0,3.8,5], target: [0,3.8,-10], span: 25 },
    { name: 'central-wall-visitor', position: [0,2.5,-5.3], target: [0,2.6,-9.78] },
    { name: 'entry-wall-hanging', position: [14,4,0], target: [20,4,0], span: 17 },
    { name: 'entry-wall-visitor', position: [12,2.1,1.8], target: [20,2.7,-3] },
    { name: 'corner-floor-context', position: [-1,2.1,-.7], target: [-6,2.2,-9.6] },
    { name: 'entry-wall-upper-context', position: [13,2.1,0], target: [20,4,-2.8] },
    { name: 'reverse', position: [-16,2.1,0], target: [12,2,0] },
    { name: 'side-negative', position: [0,4,5], target: [0,4,-10], span: 25, empty: true },
    { name: 'side-positive', position: [0,4,-5], target: [0,4,10], span: 25, empty: true },
    { name: 'end-negative', position: [8,4,0], target: [-20,4,0], span: 17, empty: true },
    { name: 'end-positive', position: [-8,4,0], target: [20,4,0], span: 17, empty: true },
    { name: 'plan', position: [0,40,0], target: [0,0,-.001], span: 33, slice: 1.3, empty: true },
  ];
  for (const view of process.argv.includes('--scan-only') || effectsOnly ? [] : views) {
    await page.evaluate(options => globalThis.__hallSurvey.view(options), view);
    await page.waitForTimeout(250);
    await page.locator('#hall-canvas').screenshot({ path: join(output, view.name + '.png') });
  }
  const hanging = await page.evaluate(async () => (await import('./js/hall.js')).getDiagnostics().hanging);
  await writeFile(join(output, 'hanging.json'), JSON.stringify(hanging, null, 2));
  await page.evaluate(() => globalThis.__hallSurvey.view({ position:[16,2.1,0], target:[-8,2,0] }));
  for (const [name, predicate] of process.argv.includes('--scan-only') || effectsOnly ? [] : [['floor-detail', item => item.kind === 'floor'], ['wall-high', item => item.kind === 'wall' && item.position[1] > 3], ['suspended-detail', item => item.kind === 'suspended'], ['corner-floor-detail', item => item.zone === 'floor-central-negative'], ['entry-wall-upper-detail', item => item.zone === 'entry-wall-upper']]) {
    const index = hanging.findIndex(predicate);
    if (index < 0) continue;
    await page.locator('#hall-select').selectOption(String(index));
    await page.waitForTimeout(300);
    await page.locator('#hall-canvas').screenshot({ path: join(output, name + '.png') });
  }
  const px = x => 70 + (x + 20) * 20, pz = z => 70 + (z + 10) * 20;
  const shapes = hanging.map(item => {
    const half = item.width / 2, dx = Math.cos(item.rotation) * half, dz = -Math.sin(item.rotation) * half;
    const color = { wall:'#273b70', floor:'#bd3c2b', suspended:'#267568' }[item.kind];
    return '<line x1="'+px(item.position[0]-dx)+'" y1="'+pz(item.position[2]-dz)+'" x2="'+px(item.position[0]+dx)+'" y2="'+pz(item.position[2]+dz)+'" stroke="'+color+'" stroke-width="5"/>';
  }).join('');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="940" height="570" viewBox="0 0 940 570"><rect width="940" height="570" fill="white"/><g font-family="Arial" fill="#222"><text x="70" y="30" font-size="23">Halle · plan d’accrochage</text><rect x="70" y="70" width="800" height="400" fill="#f7f7f7" stroke="#444"/><rect x="70" y="220" width="800" height="100" fill="#e6ecef"/><text x="390" y="280" font-size="17" fill="#69747a">Circulation libre</text><rect x="230" y="60" width="120" height="20" fill="#fff" stroke="#777"/><text x="230" y="53" font-size="13">Escalier dégagé</text>'+shapes+'<text x="70" y="510" font-size="16" fill="#273b70">Murs : '+hanging.filter(item=>item.kind==='wall').length+'</text><text x="280" y="510" font-size="16" fill="#bd3c2b">Sur socles : '+hanging.filter(item=>item.kind==='floor').length+'</text><text x="510" y="510" font-size="16" fill="#267568">Suspendues : '+hanging.filter(item=>item.kind==='suspended').length+'</text><text x="70" y="544" font-size="13" fill="#666">Vue du dessus · mur plein en haut · baies vitrées en bas · entrée de visite à droite</text></g></svg>';
  await writeFile(join(output, 'hanging-plan.svg'), svg);
  if (effectsOnly) {
    const first = hanging.findIndex(item => item.kind === 'floor');
    const timings = [];
    for (const [label, viewport] of [['desktop', {width:1440,height:1100}], ['mobile', {width:390,height:844}]]) {
      await page.setViewportSize(viewport);
      await page.locator('#hall-select').selectOption(String(first));
      await page.waitForTimeout(750);
      for (const enabled of [false,true]) {
        await page.evaluate(enabled => globalThis.__hallSurvey.effects(enabled), enabled);
        const timing = await page.evaluate(() => globalThis.__hallSurvey.timing());
        timings.push({label,enabled,...timing});
        await page.locator('#hall-canvas').screenshot({path:join(output, label + (enabled ? '-effects.png' : '-baseline.png'))});
      }
    }
    await writeFile(join(output, 'timings-renderer.json'), JSON.stringify(timings,null,2));
    console.log('Synchronized frame timings (not a phone benchmark):',timings);
  }
  console.log('Survey images and geometry:', output);
} finally { await browser?.close(); await new Promise(done => server.close(done)); }
