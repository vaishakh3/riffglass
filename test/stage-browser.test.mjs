import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { decodeStill } from '../src/ingest.mjs';
import { build } from '../src/jobs.mjs';
import { loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const arm = readFileSync(new URL('../docs/examples/arm.rg', import.meta.url), 'utf8').replace(/^export .*$/gm, '');
const ball = 'sphere(0.6m).paint("#ff00ff").withShape("tall", sphere(0.6m).scale(1, 3, 1))';
const at = 'point3(-3m, 0.6m, -3m)';

// Each case adds one object to the stage template; its mesh is made by code the page must carry itself.
const cases = {
  'vertex colors': [`object3d("extra", painted, ${at})`,
    'const painted = sphere(0.56m).vertexColors(colorField("#ff00ff").mix(colorField("#ff24dd"), fieldInput("u")))'],
  'carved stone': [`object3d("extra", carve.paint("#ff00ff"), ${at})`,
    `const pattern = noiseField(fieldInput("x"), fieldInput("z").scale(2))
const carve = sphere(0.55m, 10).displaced(0.14m, pattern, 1).warped(0.1m, pattern, pattern, pattern)`],
  'curved cable': [`object3d("extra", cable.tube(0.3m, 12, 4, 0.6).paint("#ff00ff"), route.pointAt(0.5))`,
    `const route = curve3d([point3(-2m, 0.6m, -3m), point3(-4m, 0.6m, -3m)])
const cable = curve3d([point3(-0.6m, 0m, 0m), point3(0m, 0.5m, 0m), point3(0.6m, 0m, 0m)])`],
  'profiled petal': [`object3d("extra", blade.paint("#ff00ff"), ${at})`,
    `const blade = curve3d([point3(0m, -0.5m, 0m), point3(0m, 0.3m, 0m), point3(0m, 1m, 0.3m)])
    .sweep([point2(0.08m, 0.06m), point2(0.61m, 0.22m), point2(0.035m, 0.032m)])`],
  'rounded edges': [`object3d("extra", roundedBox(1m, 1m, 0.5m, 0.2m).paint("#ff00ff"), ${at})`, ''],
  'raised lettering': [`object3d("extra", Logo.paint("#ff00ff"), ${at})`, 'input Logo: Mesh = textMesh("B8", 1m, 0.2m)'],
  'skeletal clip': [`object3d("extra", Arm, ${at}).playing("wave")`, arm],
  'boolean cut': [`object3d("extra", Cut, ${at})`, 'const Cut = box(1m, 1m, 1m).subtract(sphere(0.6m))'],
  'unwrap': [`object3d("extra", Flat, ${at})`, 'const Flat = box(1m, 1m, 1m).unwrap()'],
  'simplify': [`object3d("extra", Light, ${at})`, 'const Light = sphere(0.6m, sides = 32).simplify(0.2, 0.05m)'],
  'traced occlusion': [`object3d("extra", Shaded, ${at})`, 'const bare = merge([box(1m, 0.2m, 1m), box(0.4m, 0.6m, 0.4m).at(0m, 0.4m, 0m)]).unwrap()\ninput traced: Texture = occlusion(bare, 64)\nconst Shaded = bare.withShadeMap(traced)'],
  'pattern images': [`object3d("extra", Walled, ${at})`, 'input wall: Texture = bricks(64, 4)\ninput bumps: Texture = relief(wall, -2)\nconst Walled = box(1m, 1m, 1m).paint("#ffffff").withTexture(wall).withNormalMap(bumps).smoothTextures()'],
  'repeated image': [`object3d("extra", Paved, ${at})`, 'input tile: Texture = checker(16, 2)\nconst Paved = box(1m, 1m, 1m).paint("#ffffff").withTexture(tile).repeatTextures(3, 2)'],
  'shape clip': [`object3d("extra", Ball, ${at}).playing("grow")`, `const Ball = ${ball}.withShapeClip("grow", "tall", [shapeKey(0s, 0), shapeKey(2s, 1)])`],
  'shape at rest': [`object3d("extra", Ball, ${at}).shaping("tall", [shapeKey(0s, 0)])`, `const Ball = ${ball}`],
  'shape in full': [`object3d("extra", Ball, ${at}).shaping("tall", [shapeKey(0s, 1)])`, `const Ball = ${ball}`],
};

test('a packaged 3D game runs every mesh operation in the page', { skip: !process.env.RIFFGLASS_CHROME, timeout: 180_000 }, async t => {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const marked = {};
  for (const [name, [node, declarations]] of Object.entries(cases)) {
    const root = mkdtempSync(join(tmpdir(), 'riffglass-stage-browser-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    initializeProject(root, 'stage');
    const source = readFileSync(join(root, 'main.rg'), 'utf8');
    const cargo = 'object3d("cargo", moduleMesh, point3(state.x, 0.02m, state.z)).withRig(ModuleRig)';
    assert.ok(source.includes(cargo));
    writeFileSync(join(root, 'main.rg'), `${source.replace(cargo, `${cargo},\n        ${node}`)}\n${declarations}\n`);
    const project = loadProject(root);
    const page = await browser.newPage({ viewport: { width: 900, height: 800 } });
    page.setDefaultTimeout(20_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pathToFileURL(join(root, build(project, project.target('DockingBay')).output)).href);
    await page.click('#menu-play');
    await page.waitForFunction(() => Number(document.querySelector('#ticks')?.textContent.replace(/\D/g, '')) >= 3)
      .catch(() => assert.fail(`${name}: the game never advanced. ${errors.join(' ')}`));
    const shot = (await page.locator('canvas').first().screenshot()).toString('base64');
    const count = await page.evaluate(async shot => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(shot), letter => letter.charCodeAt(0))], { type: 'image/png' }));
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      let count = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] > 120 && data[i + 1] < 80 && data[i + 2] > 120) count++;
      return count;
    }, shot);
    marked[name] = count;
    assert.deepEqual(errors, [], name);
    await page.close();
  }
  // The magenta ball stretched to three times its height covers well over twice the pixels.
  assert.ok(marked['vertex colors'] > 100, JSON.stringify(marked));
  assert.ok(marked['carved stone'] > 100, JSON.stringify(marked));
  assert.ok(marked['curved cable'] > 100, JSON.stringify(marked));
  assert.ok(marked['profiled petal'] > 100, JSON.stringify(marked));
  assert.ok(marked['rounded edges'] > 100, JSON.stringify(marked));
  assert.ok(marked['raised lettering'] > 60, JSON.stringify(marked));
  assert.ok(marked['shape at rest'] > 200, JSON.stringify(marked));
  assert.ok(marked['shape in full'] > 2 * marked['shape at rest'], JSON.stringify(marked));
});

test('a packaged 3D game draws the shadow of a spot', { skip: !process.env.RIFFGLASS_CHROME, timeout: 60_000 }, async t => {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const shots = [];
  for (const shadows of [0, 1]) {
    const root = mkdtempSync(join(tmpdir(), 'riffglass-stage-browser-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    initializeProject(root, 'stage');
    const source = readFileSync(join(root, 'main.rg'), 'utf8');
    const plain = 'return scene3d(nodes, bayView, background = "#171121")';
    assert.ok(source.includes(plain));
    writeFileSync(join(root, 'main.rg'), source.replace(plain, `${plain}.lit(point3(0m, 3m, 4m), sunStrength = 0.2, skyStrength = 0.3)
      .withSpot(point3(4m, 6m, 4m), point3(0m, 0m, 0m), "#ffffff", 60, 20m, 40deg, 0.3, ${shadows})`));
    const project = loadProject(root);
    const page = await browser.newPage({ viewport: { width: 900, height: 800 } });
    page.setDefaultTimeout(20_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pathToFileURL(join(root, build(project, project.target('DockingBay')).output)).href);
    // Nothing is pressed, so the stage stays in its starting state in both pages.
    await page.click('#menu-play');
    await page.waitForFunction(() => Number(document.querySelector('#ticks')?.textContent.replace(/\D/g, '')) >= 3);
    // Decode Playwright's original PNG once. Sending the decoded frame
    // back as millions of JS numbers can dwarf the cost of rendering it.
    const shot = await page.locator('canvas').first().screenshot();
    const image = decodeStill(shot, 16384);
    assert.ok(image?.width && image.height && image.pixels.length === image.width * image.height * 4);
    shots.push(image);
    assert.deepEqual(errors, []);
    await page.close();
  }
  // Shadows only take light away, and take it from a visible share of the picture.
  const [plain, shaded] = shots;
  assert.deepEqual([plain.width, plain.height], [shaded.width, shaded.height]);
  const count = plain.width * plain.height;
  let [darker, lighter] = [0, 0];
  for (let i = 0; i < plain.pixels.length; i += 4) {
    const change = shaded.pixels[i] + shaded.pixels[i + 1] + shaded.pixels[i + 2]
      - plain.pixels[i] - plain.pixels[i + 1] - plain.pixels[i + 2];
    if (change < -30) darker++;
    if (change > 6) lighter++;
  }
  assert.ok(darker > count / 200 && lighter === 0, `${darker} pixels darker and ${lighter} lighter of ${count}`);
  t.diagnostic(`${darker} pixels darker of ${count}`);
});
