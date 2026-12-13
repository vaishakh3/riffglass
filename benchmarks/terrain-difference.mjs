// Regenerate with RIFFGLASS_CHROME=/path/to/chromium node benchmarks/terrain-difference.mjs output-dir
// The reference supplies heights and a baked color map only. Riffglass builds the geometry and applies the haze.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { png, graphics } from '../src/artifacts.mjs';
import { decodeStill, ingest } from '../src/ingest.mjs';
import { openOfflineWebGL } from '../src/offline-webgl.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { pictureDifference } from './picture-difference.mjs';
import { threeTerrain } from './three-terrain.mjs';

const out = resolve(process.argv[2] ?? 'build/terrain');
const [width, height] = [1280, 720];
const reference = await threeTerrain();
const root = mkdtempSync(join(tmpdir(), 'riffglass-land-'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function decode(bytes) {
  const picture = decodeStill(bytes, width);
  assert.deepEqual([picture.width, picture.height], [width, height]);
  return picture.pixels;
}
function input(name, bytes) {
  writeFileSync(join(root, name), bytes);
  return ingest(root, name).output;
}
let offline;
try {
  mkdirSync(out, { recursive: true });
  initializeProject(root, 'motion');
  const pixels = Uint8Array.from(reference.heights.flatMap(value => [value, value, value, 255]));
  const map = input('heights.png', png({ width: 256, height: 256, pixels }));
  const paint = input('paint.png', Buffer.from(reference.paint, 'base64'));
  const view = ([x, y, z]) => `perspective(point3(${x}m, ${y}m, ${z}m), point3(-500m, 330m, -300m), 60deg)`;
  // In the Three.js example MeshBasicMaterial shows the baked paint with no further surface lighting.
  // At scale 10 each height byte lifts a vertex by 10 m, across a 7,500 m square.
  writeFileSync(join(root, 'main.rg'), `input heights: Texture = textureFile("${map}")
input paint: Texture = textureFile("${paint}")
const terrain = heightField(heights, 750m, 750m, 255m).mesh().withTexture(paint).smoothTextures()
const land = object3d("ridge", terrain, point3(0m, 0m, 0m), scale = 10)
const valley = scene3d([land], ${view(reference.views[0])}, "#efd1b5")
    .lit(point3(1m, 1m, 1m), sunStrength = 0, skyStrength = 1)
    .withHaze("#efd1b5", 0.0025, "srgb")
video Terrain {
    sequence [
        ${reference.views.map(eye => `sceneShot(valley, 1s).withView(${view(eye)})`).join(',\n        ')}
    ]
}
export Terrain to "terrain.mp4" at 30fps
`);
  const project = loadProject(root);
  const timeline = core.timeline(project.plan(project.target('Terrain')).value);
  const scenes = reference.views.map((eye, i) => {
    const scene = timeline.sample(core.decimal(i));
    assert.deepEqual(scene.view.eye, eye);
    assert.deepEqual(scene.view.target, [-500, 330, -300]);
    assert.equal(scene.view.size, 60);
    return scene;
  });
  const [{ mesh, scale }] = scenes[0].objects;
  assert.equal(mesh.reduce((sum, part) => sum + part.polygons.length, 0), reference.triangles);
  assert.equal(mesh[0].texture.width, 1024);
  const used = new Set();
  let maxPositionError = 0;
  for (const part of mesh) for (const polygon of part.polygons) for (const point of polygon) {
    const [x, y, z] = point.map((value, axis) => (value + part.center[axis]) * scale);
    const [column, row] = [x, z].map(value => Math.round((value / 7500 + 0.5) * 255));
    assert.ok([column, row].every(n => n >= 0 && n < 256));
    const index = column + 256 * row;
    used.add(index);
    maxPositionError = Math.max(maxPositionError, Math.abs(y - reference.heights[index] * 10),
      Math.abs(x - (column / 255 - 0.5) * 7500), Math.abs(z - (row / 255 - 0.5) * 7500));
  }
  assert.equal(used.size, reference.heights.length);
  assert.ok(maxPositionError < 1e-6);
  offline = await openOfflineWebGL(width, height, process.env.RIFFGLASS_CHROME);
  const frames = await offline.render(scenes);
  const controls = await offline.render(scenes.map(scene => {
    const { space, ...fog } = scene.light.fog;
    return { ...scene, light: { ...scene.light, fog } };
  }));
  const results = [];
  for (const [index, scene] of scenes.entries()) {
    const cpu = graphics.raster(width, height);
    graphics.draw(cpu, scene);
    const three = Buffer.from(reference.pictures[index], 'base64');
    const webgl = frames[index];
    const [first, second] = [decode(three), decode(webgl)];
    const hashes = {};
    for (const [name, bytes] of Object.entries({ three, webgl, software: png(cpu) })) {
      hashes[name] = hash(bytes);
      writeFileSync(join(out, `${name}-${index}.png`), bytes);
    }
    results.push({ eye: scene.view.eye, hashes,
      linearHazeVsThree: pictureDifference(first, decode(controls[index])),
      webglVsThree: pictureDifference(first, second), softwareVsThree: pictureDifference(first, cpu.pixels),
      softwareVsWebgl: pictureDifference(second, cpu.pixels) });
  }
  const report = { size: [width, height], revision: reference.revision, adapter: reference.adapter,
    profile: offline.profile, heightHash: hash(pixels), textureHash: mesh[0].texture.id, maxPositionError,
    vertices: used.size, triangles: reference.triangles, results };
  writeFileSync(join(out, 'difference.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
  assert.ok(results.every(row => row.webglVsThree.meanRGB <= 4 && row.softwareVsThree.meanRGB <= 4), 'Terrain mismatch exceeds 4 code values.');
} finally {
  await offline?.close();
  rmSync(root, { recursive: true, force: true });
}
