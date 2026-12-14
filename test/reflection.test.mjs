import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pictureDifference } from '../benchmarks/picture-difference.mjs';
import { graphics } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { capture } from '../src/jobs.mjs';
import { core, loadProject, validateTake } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const width = 240, height = 160;
const wall = 'sheet(14m, 12m, 1, 1).reflecting().rotate(90deg, 0deg, 0deg).at(0m, 0m, 0.2m)';
const camera = 'perspective(point3(0m, 0m, 5m), point3(0m, 0m, 0m), 45deg)';
const source = `
const wall = ${wall}
const mark = sphere(0.42m, 24).paint("#000000").material(0, 1, "#ff1300")
const back = box(20m, 16m, 0.1m).paint("#000000").material(0, 1, "#00ff00")
const origin = point3(0m, 0m, 0m)
const hinge = group3d("pivot", origin).motion([
    poseKey(0s, origin, -11deg, 1),
    poseKey(1s, point3(0.3m, 0m, -0.25m), 15deg, 1.2),
    poseKey(2s, origin, 9deg, 1, 8deg, 12deg)
])
const lens = ${camera}
const room = scene3d([
    hinge,
    object3d("wall", wall, origin, "pivot"),
    object3d("mark", mark, point3(1m, 0.55m, 6m)),
    object3d("back", back, point3(0m, 0m, -1.5m), "pivot")
], lens, "#000000").lit(point3(0m, 1m, 0m), sunStrength = 0, skyStrength = 0)
`;
function value(body, name = 'room') {
  const { declarations } = compile('mirror.rg', () => body);
  return core.createEvaluator([...declarations]).evaluate('mirror.rg#' + name);
}
function render(scene) {
  const surface = graphics.raster(width, height);
  graphics.draw(surface, scene);
  return surface.pixels;
}
function centroid(pixels) {
  let red = 0, green = 0, x = 0, y = 0;
  for (let at = 0; at < pixels.length; at += 4) {
    const i = at / 4;
    if (pixels[at] > 120) {
      x += i % width + 0.5;
      y += Math.floor(i / width) + 0.5;
      red++;
    }
    if (pixels[at + 1] > 120) green++;
  }
  assert.equal(green, 0, 'Geometry behind the mirror leaked into the image.');
  assert.ok(red > 50, `Only ${red} red pixels.`);
  return [x / red, y / red];
}

test('a moving wall reflects a marker behind the camera from its actual scaled face', () => {
  const room = value(source);
  for (const t of [0, 0.25, 0.5, 1, 0.75, 0]) {
    const scene = core.sampleScene(room, core.decimal(t));
    // Project the virtual marker directly, independently of the reflected
    // view used by all three renderers. The hinge is behind the face.
    const angle = (-11 + 26 * t) * Math.PI / 180;
    const nx = Math.sin(angle), nz = Math.cos(angle);
    const distance = nx * (1 - 0.3 * t) + nz * (6 + 0.25 * t) - 0.2 * (1 + 0.2 * t);
    const depth = 5 - (6 - 2 * nz * distance);
    const focal = height / (2 * Math.tan(Math.PI / 8));
    const x = width / 2 + (1 - 2 * nx * distance) * focal / depth;
    const y = height / 2 - 0.55 * focal / depth;
    const [u, v] = centroid(render(scene));
    assert.ok(Math.hypot(x - u, y - v) < 0.65, `t=${t} expected ${x},${y} got ${u},${v}`);
  }
});

test('reflecting requires rigid coplanar geometry and a single reflected camera', () => {
  const fail = (mesh, message = /one plane/) => assert.throws(() => value('const wall = ' + mesh, 'wall'), { code: 'RG302', message });
  fail('box(2m, 1m, 0.1m).reflecting()');
  fail('sphere(1m).reflecting()');
  fail('sheet(2m, 1m, 1, 1).glass(0m).reflecting()');
  fail('sheet(2m, 1m, 1, 1).reflecting().waving([wave(1m, 0.1m)])', /flat mirror/);
  fail('sheet(2m, 1m, 1, 1).reflecting().clear()', /flat mirror/);
  for (const mesh of ['wall', 'sheet(3m, 1m, 1, 1).mirroring()']) {
    const body = source.replace('    hinge,', `    hinge, object3d("also", ${mesh}, origin),`);
    assert.throws(() => value(body), { code: 'RG308', message: /one reflecting object/ });
  }
});

test('a stage recording keeps the plane rigid and rejects conflicting views', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-mirror-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), source + `
record State(t: Int)
system stepTime(s: State, keys: WorldInput) -> State { return State(s.t + 1) }
fn draw(s: State) -> Scene3D {
    return scene3d([
        object3d("wall", wall, origin, yaw = s.t * 0.5deg, roll = 4deg),
        object3d("mark", mark, point3(1m, 0.55m, 6m))
    ], lens, "#000000").lit(point3(0m, 1m, 0m), sunStrength = 0, skyStrength = 0)
}
game Hall { initial = State(0) step = stepTime draw = draw tickRate = 30 }
export Hall to "hall.html"
input run = takeFile("takes/hall.take")
video Look { sequence [run.window(0s, 1s).interpolated()] }
export Look to "look.mp4" at 24fps
`);
  writeFileSync(join(root, 'play.json'), JSON.stringify({ commands: [{ ticks: 30, keys: [] }] }));
  const result = capture(loadProject(root), 'Hall', 'takes/hall.take', undefined, 'play.json');
  const take = JSON.parse(readFileSync(join(root, result.output)));
  const project = loadProject(root);
  const data = validateTake(take, 'hall.take', undefined, { hydrate: true });
  const film = core.timeline(project.plan(project.target('Look')).value);
  const frame = t => film.sample(core.decimal(t), false);
  const observed = frame(0.25), [mirror] = observed.objects;
  assert.ok(mirror.mesh[0].mirror.planar);
  assert.ok(Math.abs(mirror.yaw - 3.75) < 1e-8);
  assert.ok(centroid(render(observed))[0] > centroid(render(frame(0.75)))[0] + 10);
  const surface = data.scene.assets[data.samples[0][2][0][1]][0];
  for (const patch of [{ clear: 2 }, { ripple: 0.9 }, { planar: 'yes' }, { blur: -1 }, { blur: 17 }]) {
    const old = surface.mirror;
    surface.mirror = { ...old, ...patch };
    assert.throws(() => validateTake(data, 'bad.take'), { code: 'RG305', message: /stage mesh/ });
    surface.mirror = old;
  }
  data.samples[0][2][1][1] = data.samples[0][2][0][1];
  assert.throws(() => validateTake(data, 'ambiguous.take'), { code: 'RG305', message: /one reflecting object/ });
});

test('a framed disk reflects only in the opening and accepts rigid rotation', () => {
  const dial = 'merge([disk(0.5m).reflecting(), disk(0.7m, inner = 0.5m).paint("#000000").material(0, 1, "#0000ff")]).rotate(90deg, 0deg, 0deg)';
  const body = source.replace(wall, dial).replace('1m, 0.55m, 6m', '0m, 0m, 6m')
    .replace('    hinge,', '').replaceAll(', "pivot"', '').replace('sphere(0.42m, 24)', 'box(10m, 10m, 0.5m)');
  const pixels = render(core.sampleScene(value(body), core.decimal(0)));
  const pixel = x => Array.from(pixels.slice((80 * width + x) * 4, (80 * width + x) * 4 + 3));
  assert.ok(pixel(120)[0] > 245);
  assert.ok(pixel(143)[2] > 245);
  assert.ok(pixel(152)[1] > 245);
  const mismatched = 'merge([disk(0.5m).reflecting(), disk(0.7m, inner = 0.5m).reflecting(2px)])';
  assert.throws(() => value(source.replace(wall, mismatched)), { code: 'RG308', message: /same blur/ });
});

test('a moving plane clips a panel that crosses the hinge', () => {
  const crossing = source.replace('point3(0m, 0m, -1.5m), "pivot"', 'point3(0m, 0m, -0.25m)');
  const room = value(crossing);
  for (const t of [0, 1]) {
    const pixels = render(core.sampleScene(room, core.decimal(t)));
    const clipped = [0, 0];
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 1] > 180) clipped[+(i / 4 % width >= width / 2)]++;
    assert.ok(clipped[t] > 500);
    assert.equal(clipped[1 - t], 0);
  }
});

const softened = (sigma, opacity = 1, foreground = false) => {
  let input = source.replace('.reflecting()', `.reflecting(${sigma}px)`)
    .replace('1, "#ff1300")', `1, "#ff1300").opacity(${opacity})`);
  if (foreground) input = input.replace('    hinge,', `    hinge,
    object3d("flag", box(0.4m, 0.5m, 0.3m).paint("#000000").material(0, 1, "#0000ff"), point3(-1m, 0m, 2m)),`);
  return core.sampleScene(value(input), core.decimal(0.5));
};
function energy(pixels) {
  let total = 0, peak = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const light = graphics.linear[pixels[i]];
    total += light;
    peak = Math.max(light, peak);
  }
  return { total, peak };
}

test('soft mirrors conserve linear light and apply partial coverage once', () => {
  const sharp = render(softened(0));
  const full = energy(sharp), thin = energy(render(softened(0, 0.25)));
  assert.ok(full.peak > 0.98);
  assert.ok(Math.abs(thin.peak - full.peak * 0.25) < 0.01);
  let last = full.peak;
  for (const blur of [0.1, 1.5, 4, 8, 16]) {
    const soft = render(softened(blur));
    const { total, peak } = energy(soft);
    assert.ok(Math.abs(total / full.total - 1) < 0.025, `${blur}px preserved ${total / full.total}`);
    assert.ok(peak <= last);
    last = peak;
    // Independent 2D convolution of the sharp red marker at a grid of
    // positions. Account for the 8-bit sRGB round-trip of both images.
    const radius = Math.ceil(3 * blur);
    const weights = [];
    let sum = 0;
    for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
      const w = Math.exp(-(dx * dx + dy * dy) / (2 * blur * blur));
      weights.push([dx, dy, w]);
      sum += w;
    }
    for (let y = 48; y <= 108; y += 5) for (let x = 83; x <= 183; x += 5) {
      let expected = 0;
      for (const [dx, dy, w] of weights) expected += w * graphics.linear[sharp[4 * ((y + dy) * width + x + dx)]];
      const actual = graphics.linear[soft[4 * (y * width + x)]];
      assert.ok(Math.abs(expected / sum - actual) < 0.009, `${blur}px at (${x},${y}) expected ${expected / sum}, got ${actual}`);
    }
  }
  assert.ok(last < full.peak / 4);
  assert.throws(() => softened(17), { code: 'RG302', message: /16px/ });
  assert.throws(() => softened(-0.1), { code: 'RG302', message: /16px/ });
});

function checkForeground(sharp, soft) {
  let visible = 0;
  for (let i = 0; i < sharp.length; i += 4) {
    // The flag also appears in the mirror. The direct image ends at
    // x=71 even at the far corner (z=1.85). Its reflection starts at x=81.
    if (i / 4 % width >= 76 || sharp[i + 2] < 245) continue;
    for (let j = 0; j < 4; j++) assert.equal(sharp[i + j], soft[i + j], `foreground at ${i / 4}`);
    visible++;
  }
  assert.ok(visible > 500);
}

test('changing mirror softness leaves a solid foreground sharp', () => {
  checkForeground(render(softened(0, 1, true)), render(softened(16, 1, true)));
});

for (const backend of ['webgl', 'webgpu']) test(backend + ' follows the software reflection through camera roll and changing projection', {
  skip: !process.env.RIFFGLASS_CHROME || process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, async t => {
  const perspective = value(source);
  const rolled = value(source.replace(camera, camera + '.rolled(-20deg)'));
  const parallel = value(source.replace(camera, 'orthographic(point3(0m, 0m, 5m), point3(0m, 0m, 0m), 6m).rolled(12deg)'));
  const water = value(source.replace(wall, 'sheet(12m, 8m, 1, 1).mirroring(0)').replace(camera,
    'perspective(point3(0m, 5m, 2m), point3(0m, 0m, 0m), 52deg)'));
  const images = [[perspective, 0], [perspective, 1], [rolled, 1.5], [parallel, 0.5], [rolled, 2],
    [water, 0], [perspective, 0]].map(([room, t]) => core.sampleScene(room, core.decimal(t)));
  images.splice(-1, 0, softened(0, 0.25), softened(1.5), softened(3, 0.5), softened(8), softened(16),
    softened(0, 1, true), softened(16, 1, true));
  const renderer = await openOfflineBrowser(width, height, process.env.RIFFGLASS_CHROME, { antialias: false, renderer: backend })
    .catch(error => {
      if (backend === 'webgpu' && !process.env.RIFFGLASS_WEBGPU_TEST && error.notes?.some(note => note.includes('open a WebGPU adapter'))) return;
      throw error;
    });
  if (!renderer) return t.skip('No WebGPU adapter on this host.');
  t.after(() => renderer.close());
  const frames = await renderer.render(images);
  checkForeground(decodeStill(frames.at(-3), width).pixels, decodeStill(frames.at(-2), width).pixels);
  const scores = [];
  for (const [i, png] of frames.entries()) {
    const gpu = decodeStill(png, width).pixels;
    const cpu = render(images[i]);
    const delta = pictureDifference(gpu, cpu);
    if (i < 5 || i === images.length - 1) {
      const [x, y] = centroid(cpu), [u, v] = centroid(gpu);
      assert.ok(Math.hypot(x - u, y - v) < 0.4);
    }
    if (i > 5 && i < images.length - 1) {
      const a = energy(gpu), b = energy(cpu);
      assert.ok(Math.abs(a.total / b.total - 1) < 0.04 && Math.abs(a.peak - b.peak) < 0.025,
        `frame ${i}: ${JSON.stringify({ a, b })}`);
    }
    scores.push(delta.meanRGB.toFixed(3));
    assert.ok(delta.meanRGB < 1 && delta.shareOver8 < 0.02, `frame ${i}: ${JSON.stringify(delta)}`);
  }
  assert.deepEqual(frames.at(-1), frames[0]);
  t.diagnostic('Mean RGB errors ' + scores.join(', '));
});
