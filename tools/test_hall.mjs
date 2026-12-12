import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, expect } from '@playwright/test';
import { hangingObstacles, movementClear, navigationPath } from '../docs/js/hall-layout.js';
import { checkFloorOcclusion } from './check_floor_occlusion.mjs';
import { checkHallLighting } from './check_hall_lighting.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../docs');
const catalog = JSON.parse(await readFile(join(root, 'data/posters.json'), 'utf8'));
const artifacts = await mkdtemp(join(tmpdir(), 'exhibition-hall-'));
console.log(`Screenshots: ${artifacts}`);
const prefix = '/virtual-exhibition/';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (!pathname.startsWith(prefix)) { response.writeHead(404).end(); return; }
    const path = resolve(root, pathname.slice(prefix.length) || 'index.html');
    if (!path.startsWith(root + sep)) { response.writeHead(403).end(); return; }
    const data = await readFile(path);
    response.writeHead(200, { 'Content-Type': mime[extname(path)] || 'application/octet-stream' });
    response.end(data);
  } catch { response.writeHead(404).end(); }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${server.address().port}${prefix}`;
let browser;
try {
  const useFirefox = process.env.PLAYWRIGHT_BROWSER === 'firefox';
  browser = await (useFirefox ? firefox : chromium).launch(useFirefox ? {
    executablePath: process.env.PLAYWRIGHT_FIREFOX_EXECUTABLE_PATH || undefined,
  } : {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const exceptions = [], errors = [], requests = [];
  page.on('pageerror', (error) => exceptions.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('request', (request) => requests.push(request.url()));
  const diagnostic = () => page.evaluate(async () => (await import('./js/hall.js')).getDiagnostics());
  await page.goto(`${base}halle.html`);
  await expect(page.locator('#hall-stage')).toHaveAttribute('data-state', 'complete', { timeout: 45000 });
  const stats = await diagnostic();
  console.log('Scene:', { state: stats.state, parts: stats.parts, posters: stats.posters, triangles: stats.triangles, zones: new Set(stats.hanging.map(item => item.zone)).size });
  assert.equal(stats.parts, 5);
  assert.equal(stats.posters, catalog.posters.length);
  assert.equal(stats.garageMaterials, 1);
  assert.equal(stats.sharedSurface, true);
  assert.equal(stats.aoChannel, 1);
  assert.equal(stats.aoMeshes, 5);
  assert.equal(stats.hdrSky, true);
  assert.equal(stats.boxProjectedProbe, true);
  assert.equal(stats.sunIntensity, 7);
  assert.equal(stats.fogDensity, 0.006);
  assert.equal(stats.probeIntensity, 4);
  assert.equal(stats.roughnessContrast, 3);
  assert(stats.triangles > 10000, 'Real garage geometry rendered');
  for (const texture of ['albedo.webp', 'normal.webp', 'surface.webp', 'ao.webp', 'sky.hdr',
    ...['px', 'nx', 'py', 'ny', 'pz', 'nz'].map((face) => `hall-${face}.hdr`)]) {
    assert.equal(requests.filter((url) => new URL(url).pathname.endsWith('/models/garage/' + texture)).length, 1, `One shared request for ${texture}`);
  }
  assert(requests.every((url) => url.startsWith(base)), 'All runtime assets are hosted under the repository prefix');
  assert(!requests.some((url) => url.includes('/posters/detail/')), 'No full-resolution reading images in 3D');
  await page.screenshot({ path: join(artifacts, 'overview.png'), fullPage: true });
  // Same scene/camera with a neutral AO texture for visual comparison.
  const neutralAO = await context.newPage();
  await neutralAO.route('**/ao.webp?*', (route) => route.fulfill({
    contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC', 'base64'),
  }));
  await neutralAO.goto(`${base}halle.html`);
  await expect(neutralAO.locator('#hall-stage')).toHaveAttribute('data-state', 'complete', { timeout: 45000 });
  await neutralAO.screenshot({ path: join(artifacts, 'overview-without-ao.png'), fullPage: true });
  await neutralAO.close();
  // Real wheel events must preserve elevated framing when approaching/receding.
  const highest = stats.hanging.reduce((best, item, index, items) => item.view[1] > items[best].view[1] ? index : best, 0);
  assert(stats.hanging[highest].view[1] > 3, 'Exercise an elevated poster viewpoint');
  for (const index of [highest, 0]) {
    await page.locator('#hall-select').selectOption(String(index));
    await page.locator('#hall-canvas').hover();
    for (const delta of [-80, 80]) {
      const beforeWheel = await diagnostic();
      await page.mouse.wheel(0, delta);
      await expect.poll(async () => {
        const afterWheel = await diagnostic();
        return Math.hypot(afterWheel.camera[0] - beforeWheel.camera[0], afterWheel.camera[2] - beforeWheel.camera[2]);
      }).toBeGreaterThan(.1);
      const afterWheel = await diagnostic();
      assert.equal(afterWheel.camera[1], beforeWheel.camera[1], `Wheel preserves height for poster ${index}, delta ${delta}`);
      assert.deepEqual(afterWheel.viewAngles, beforeWheel.viewAngles, 'Wheel preserves viewing direction');
      assert.equal(afterWheel.selected, index, 'Wheel keeps the selected contribution');
      assert(movementClear(afterWheel.camera, afterWheel.camera, hangingObstacles(stats.hanging)), 'Wheel respects panel footprints');
    }
  }
  await page.locator('#hall-overview').click();
  // Dragging right/down grabs the scene in that direction on both axes.
  const dragStart = await diagnostic();
  const canvasBounds = await page.locator('#hall-canvas').boundingBox();
  const mouseX = canvasBounds.x + canvasBounds.width / 2, mouseY = canvasBounds.y + canvasBounds.height / 2;
  await page.mouse.move(mouseX, mouseY);
  await page.mouse.down();
  await page.mouse.move(mouseX + 70, mouseY + 45, { steps: 5 });
  await page.mouse.up();
  const dragEnd = await diagnostic();
  assert(dragEnd.viewAngles.yaw > dragStart.viewAngles.yaw);
  assert(dragEnd.viewAngles.pitch > dragStart.viewAngles.pitch);
  assert.deepEqual(dragEnd.camera, dragStart.camera, 'Dragging rotates without moving');
  assert.equal(dragEnd.selected, dragStart.selected, 'Dragging does not select a poster');
  await page.locator('#hall-next').click();
  await expect(page.locator('#hall-title')).toHaveText(catalog.posters[0].metadata.title);
  await expect(page.locator('#hall-read')).toHaveAttribute('href', `./index.html#poster=${catalog.posters[0].id}`);
  await expect.poll(async () => (await diagnostic()).highResolutionPosterTextures).toBe(1);
  await page.screenshot({ path: join(artifacts, 'poster.png'), fullPage: true });
  // Every contribution has one stop, grouped by the surveyed hanging areas.
  const tour = await page.locator('#hall-select option').evaluateAll((options) =>
    options.filter((option) => option.value !== '').map((option) => Number(option.value)));
  assert.deepEqual([...tour].sort((a, b) => a - b), catalog.posters.map((_, index) => index));
  assert.equal(new Set(stats.hanging.map(item => item.zone)).size, 17);
  assert(stats.hanging.some(item => item.kind === 'suspended'));
  assert(stats.hanging.some(item => item.kind === 'wall'));
  assert(stats.hanging.filter(item => item.zone.startsWith('central-')).length <= 9, 'The central wall stays within its surveyed capacity');
  assert.equal(stats.hanging.filter(item => item.zone.startsWith('entry-wall-')).length, 5);
  assert(!stats.hanging.some(item => item.zone === 'far-wall'), 'Both isolated contributions leave the corner');
  assert(stats.hanging.filter(item => item.kind === 'floor').length >= Math.ceil(catalog.posters.length / 3));
  assert.equal(stats.floorPanelOccluders, stats.hanging.filter(item => item.kind === 'floor').length);
  assert(stats.entrance.surfaceReady, 'The cubic metal entrance material is loaded');
  assert(stats.entrance.openingBlocked, 'The entrance no longer opens onto a white void');
  const cubeUV = await page.evaluate(async () => {
    const { cubicBoxGeometry } = await import('./js/entrance.js');
    const geometry = cubicBoxGeometry([.4, 4.2, 5.7], 2);
    const uv = geometry.attributes.uv;
    const spans = geometry.groups.map(group => {
      const vertices = [...new Set(geometry.index.array.slice(group.start, group.start + group.count))];
      const u = vertices.map(vertex => uv.getX(vertex)), v = vertices.map(vertex => uv.getY(vertex));
      return [Math.max(...u) - Math.min(...u), Math.max(...v) - Math.min(...v)];
    });
    geometry.dispose();
    return spans;
  });
  const expectedUV = [[2.85, 2.1], [2.85, 2.1], [.2, 2.85], [.2, 2.85], [.2, 2.1], [.2, 2.1]];
  assert(cubeUV.every((face, i) => face.every((value, axis) => Math.abs(value - expectedUV[i][axis]) < 1e-5)), 'All six faces have metric cubic UVs');
  for (let position = 0; position < tour.length; position += 1) {
    if (position) await page.locator('#hall-next').click();
    const stop = await diagnostic();
    assert.equal(stop.selected, tour[position]);
    assert(stop.camera.every((value, axis) => Math.abs(value - stop.hanging[stop.selected].view[axis]) < .001));
    assert(stop.visibility.insideFrame, `Poster ${stop.selected} must fit in the viewport`);
    assert.equal(stop.visibility.blockedSamples, 0, `Poster ${stop.selected}: ${JSON.stringify(stop.visibility)}`);
    await expect(page.locator('#hall-position')).toHaveText(`${position + 1} / ${tour.length}`);
  }
  await page.locator('#hall-next').click();
  assert.equal((await diagnostic()).selected, tour[0], 'The tour loops without skipping a poster');
  for (let position = tour.length - 1; position >= 0; position -= 1) {
    await page.locator('#hall-previous').click();
    assert.equal((await diagnostic()).selected, tour[position], 'Previous retraces the tour');
  }
  await page.locator('#hall-overview').click();
  await page.locator('#hall-previous').click();
  assert.equal((await diagnostic()).selected, tour.at(-1), 'Previous from overview starts at the last tour stop');
  await page.locator('#hall-select').selectOption(String(tour[1]));
  await page.locator('#hall-previous').click();
  assert.equal((await diagnostic()).selected, tour[0], 'Selection list and arrows share the same route');
  // Exercise the animated path too, rather than only reduced-motion jumps.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const firstStop = await diagnostic();
  await page.locator('#hall-next').click();
  const targetView = firstStop.hanging[tour[1]].view;
  await expect.poll(async () => {
    const frame = await diagnostic();
    assert(Math.abs(frame.viewAngles.yaw - firstStop.viewAngles.yaw) <= Math.PI + .001, 'Transitions use the shortest turn');
    return Math.max(...frame.camera.map((value, axis) => Math.abs(value - targetView[axis])));
  }).toBeLessThan(.001);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const obstacles = hangingObstacles(stats.hanging);
  const bounds = { x: [-17.5, 17.5], z: [-7.8, 7.8] };
  const detour = tour.findIndex((index, i) => navigationPath(stats.hanging[index].view, stats.hanging[tour[(i + 1) % tour.length]].view, obstacles, bounds).length > 2);
  assert(detour >= 0, 'At least one transition needs to go around an island');
  await page.locator('#hall-select').selectOption(String(tour[detour]));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('#hall-next').click();
  await expect.poll(async () => {
    const frame = await diagnostic();
    assert(movementClear(frame.camera, frame.camera, obstacles), 'Animated camera remains outside all panel footprints');
    return frame.transitionActive;
  }, { timeout: 6000, intervals: [40, 60, 100] }).toBe(false);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('#hall-select').selectOption(String(tour[0]));
  const before = (await diagnostic()).camera;
  await page.locator('#hall-canvas').focus();
  await page.keyboard.down('z');
  await page.waitForTimeout(400);
  await page.keyboard.up('z');
  assert.notDeepEqual((await diagnostic()).camera, before, 'Keyboard movement changes position');
  const unknown = catalog.posters.findIndex((poster) => !poster.metadata.author);
  if (unknown >= 0) {
    await page.locator('#hall-select').selectOption(String(unknown));
    await expect(page.locator('#hall-author')).toBeHidden();
  }
  await page.locator('#hall-overview').click();
  await expect(page.locator('#hall-title')).toHaveText('Le garage');
  await expect(page.locator('#hall-read')).toBeHidden();
  assert.equal((await diagnostic()).highResolutionPosterTextures, 0);
  assert.deepEqual(exceptions, []);
  assert.deepEqual(errors, []);

  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.locator('#hall-next').click();
  await expect(page.locator('#hall-title')).toHaveText(catalog.posters[0].metadata.title);
  await page.screenshot({ path: join(artifacts, 'mobile.png'), fullPage: true });
  for (const index of tour) {
    await page.locator('#hall-select').selectOption(String(index));
    const mobile = await diagnostic();
    assert(mobile.visibility.insideFrame, `Mobile framing for poster ${index}`);
    assert.equal(mobile.visibility.blockedSamples, 0, `Mobile visibility for poster ${index}`);
  }
  await page.locator('#hall-next').click();

  if (!useFirefox) {
    const touchStart = await diagnostic();
    const bounds = await page.locator('#hall-canvas').boundingBox();
    const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
    const session = await context.newCDPSession(page);
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 0 }] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 55, y: y + 40, id: 0 }] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const touchEnd = await diagnostic();
    assert(touchEnd.viewAngles.yaw > touchStart.viewAngles.yaw);
    assert(touchEnd.viewAngles.pitch > touchStart.viewAngles.pitch);
    assert.equal(touchEnd.selected, touchStart.selected);
    await session.detach();
  }

  await page.goto(`${base}halle.html#poster=${catalog.posters[2].id}`);
  await expect(page.locator('#hall-title')).toHaveText(catalog.posters[2].metadata.title, { timeout: 30000 });
  await expect(page.locator('#hall-stage')).toHaveAttribute('data-state', 'complete', { timeout: 30000 });

  await page.locator('#hall-next').click();
  assert.equal((await diagnostic()).selected, tour[(tour.indexOf(2) + 1) % tour.length], 'Deep links resume the physical tour');

  // The early scene remains usable while secondary model parts are still pending.
  let release;
  const gate = new Promise((done) => { release = done; });
  await page.route('**/garage-e.glb?*', async (route) => { await gate; await route.continue(); });
  await page.goto(`${base}halle.html`);
  await expect(page.locator('#hall-stage')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
  await expect(page.locator('#hall-next')).toBeEnabled();
  assert((await diagnostic()).parts < 5);
  release();
  await expect(page.locator('#hall-stage')).toHaveAttribute('data-state', 'complete', { timeout: 30000 });
  await page.unroute('**/garage-e.glb?*');
  await checkHallLighting(page);
  await checkFloorOcclusion(page);
  assert.deepEqual(exceptions, []);
  assert.deepEqual(errors, []);

  // A failed reflection face keeps the visit usable with the HDR sky fallback.
  const partial = await context.newPage();
  await partial.route('**/hall-px.hdr?*', (route) => route.abort());
  await partial.goto(`${base}halle.html`);
  await expect(partial.locator('#hall-stage')).toHaveAttribute('data-state', 'partial', { timeout: 45000 });
  const partialStats = await partial.evaluate(async () => (await import('./js/hall.js')).getDiagnostics());
  assert.equal(partialStats.hdrSky, true);
  assert.equal(partialStats.boxProjectedProbe, false);
  await expect(partial.locator('#hall-next')).toBeEnabled();
  await partial.close();

  const fallback = await context.newPage();
  await fallback.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      return type.startsWith('webgl') ? null : original.call(this, type, ...rest);
    };
  });
  await fallback.goto(`${base}halle.html`);
  await expect(fallback.locator('#hall-error')).toBeVisible();
  await expect(fallback.getByRole('link', { name: 'Voir les affiches en 2D', exact: true })).toHaveAttribute('href', './index.html');
  await fallback.close();
  console.log('PASS: real WebGL garage; 5 parts; single shared material/atlas; progressive opening; mixed hanging, every poster unobstructed on desktop/mobile, poster navigation, keyboard movement, resolution eviction; mobile; deep links; no-WebGL fallback.');
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
}
