import assert from 'node:assert/strict';
import test from 'node:test';
import { pictureDifference } from '../benchmarks/picture-difference.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { graphics } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';
import { boundary, crossGlass } from '../src/path-glass.mjs';
import { length, samples } from '../src/path-sampling.mjs';

const near = (a, b, tolerance = 1e-10) => assert.ok(Math.abs(a - b) < tolerance, `${a} vs ${b}`);
const normal = [0, 0, 1];
const world = body => {
  const { declarations } = compile('main.rg', () => `const Output = ${body}`);
  return core.createEvaluator(JSON.parse(JSON.stringify([...declarations]))).evaluate('main.rg#Output');
};
const pane = (body, yaw = 0, scale = 1) => ({ id: 'pane', mesh: world(body), position: [0, 0, 0], yaw, scale });
const lightBox = 'box(20m, 10m, 0.1m).paint("#000000").material(0, 1, "#ffffff")';
const screen = mesh => ({ id: 'screen', mesh, position: [0, 0, -2], scale: 1, yaw: 0 });
function read(objects, paths = 4, extra = {}) {
  const surface = graphics.raster(1, 1);
  graphics.draw(surface, {
    kind: 'scene3d', objects, view: { mode: 'orthographic', eye: [0, 0, 4], target: [0, 0, 0], size: 0.005 },
    light: { toSun: [0, 0, 1], sun: '#ffffff', sunStrength: 0, sky: '#ffffff', skyStrength: 0, ...extra },
    tracing: { samples: paths, bounces: 0, seed: 764, denoise: false, clamp: 0 }, background: '#000000',
  });
  return Array.from(surface.pixels.subarray(0, 3));
}

test('Snell refraction, normal-incidence Fresnel, critical angle and reversibility', () => {
  near(boundary([0, 0, -1], normal, 1, 1.5).reflectance, 0.04);
  const incident = [Math.sqrt(0.75), 0, -0.5];
  const { transmitted, reflectance } = boundary(incident, normal, 1, 1.5);
  near(transmitted[0], incident[0] / 1.5);
  near(length(transmitted), 1);
  const reversed = boundary(transmitted.map(x => -x), [0, 0, -1], 1.5, 1);
  near(reversed.reflectance, reflectance);
  for (let c = 0; c < 3; c++) near(reversed.transmitted[c], -incident[c]);
  assert.deepEqual(boundary(incident, normal, 1.5, 1), { reflectance: 1 });
  assert.deepEqual(boundary(incident, normal, 1, 1), { transmitted: incident, reflectance: 0 });
});

test('a colored volume uses the actual world distance and a nested air pocket stops absorption', () => {
  const back = screen(world(lightBox));
  const slab = 'box(3m, 3m, 0.6m).glass(0.09m, 1, "#00ad61", 0.6m)';
  const first = pane(slab);
  assert.deepEqual(read([back, first]), [0, 173, 97]);
  const twice = read([back, pane(slab, 0, 2)]);
  for (const [c, code] of [0, 173, 97].entries()) near(twice[c], graphics.srgb(graphics.linear[code] ** 2), 0.6);
  const pocket = { ...pane('box(0.3m, 0.3m, 0.3m).glass(0.3m, 1)'), id: 'bubble' };
  const half = read([back, first, pocket]);
  for (const [c, code] of [0, 173, 97].entries()) near(half[c], graphics.srgb(Math.sqrt(graphics.linear[code])), 0.6);
  assert.deepEqual(read([back, pane('box(3m,3m,0.8m).glass(0.5m, 1, "#0030ff", 0m)')]), [255, 255, 255]);
});

test('a parallel-sided tilted slab shifts a narrow target by the analytic displacement', () => {
  const angle = Math.PI / 4, ior = 1.5, thickness = 0.6;
  const inside = Math.asin(Math.sin(angle) / ior);
  const offset = thickness * Math.sin(angle - inside) / Math.cos(inside);
  const mark = screen(world(`box(0.018m, 1m, 0.01m).at(-${offset}m, 0m, 0m).material(0, 1, "#ffffff")`));
  assert.deepEqual(read([mark]), [0, 0, 0]);
  const solid = pane('box(3m, 3m, 0.6m).glass(0.6m, 1.5)', 45);
  const thin = pane('box(3m, 3m, 0.6m).glass(0m, 1.5)', 45);
  assert.ok(read([mark, solid], 128)[0] > 225);
  assert.deepEqual(read([mark, thin], 128), [0, 0, 0]);
  const white = read([screen(world(lightBox)), pane('box(3m, 3m, 0.6m).glass()')], 1024);
  // Repeated internal reflections give (1 - F) / (1 + F) total transmission.
  near(graphics.linear[white[0]], 0.96 / 1.04, 0.022);
});

test('dispersion separates rays, preserves neutral energy across unequal band counts and closes the stack', () => {
  const glass = { thickness: 0.5, ior: 1.6, tint: '#ffffff', distance: 1, amount: 1, dispersion: 1 };
  const paths = 16;
  const seq = samples({ seed: 45, samples: paths, bounces: 0 });
  const transmit = { band: seq.band, extra: () => 0.8 };
  const incident = [Math.sqrt(0.5), 0, -Math.sqrt(0.5)];
  const sum = [0, 0, 0], angles = [];
  for (let i = 0; i < paths; i++) {
    seq.begin(5, i);
    const state = { crossings: 0, media: [] }, tint = [1, 1, 1];
    const s = { glass, normal, geometric: normal, glassAlpha: 0, albedo: [1, 1, 1] };
    const ray = crossGlass(state, s, true, incident, tint, transmit, paths);
    assert.equal(state.media.length, 1);
    angles[state.channel] = ray[0];
    const out = crossGlass(state, s, false, ray, tint, transmit, paths);
    assert.equal(state.media.length, 0);
    near(out[0], incident[0]);
    for (let c = 0; c < 3; c++) sum[c] += tint[c] / paths;
  }
  assert.ok(angles[0] > angles[1] && angles[1] > angles[2]);
  for (const value of sum) near(value, 1);
});

const width = 172, height = 124;
function render(scene) {
  const target = graphics.raster(width, height);
  graphics.draw(target, scene);
  return target.pixels;
}

function display() {
  const bars = ['#ff650c', '#dbe2ff', '#34105e', '#f798a2', '#1d8464', '#fff980', '#20202e'];
  const board = screen(bars.flatMap((hex, i) => world(`box(0.45m, 3m, 0.1m).material(0, 1, "${hex}").at(${(i - 3) * 0.45}m, 0m, 0m)`)));
  const view = { mode: 'orthographic', eye: [0, 0, 5], target: [0, 0, 0], size: 3.2 };
  const light = { toSun: [0, 0, 1], sun: '#ffffff', sky: '#ffffff', skyStrength: 0, sunStrength: 0, shadows: 0 };
  return { kind: 'scene3d', objects: [board], view, light, background: '#222648' };
}

test('raster glass follows the analytical displacement, absorbs linearly in world scale and honors 0m film', () => {
  const scene = display();
  const clear = render(scene);
  const center = (height / 2 * width + width / 2) * 4;
  const pixel = frame => Array.from(frame.slice(center, center + 3));
  assert.deepEqual(pixel(clear), [247, 152, 162]);
  const box = 'box(3m, 3m, 0.6m)';
  const see = (args, angle = 0, scale = 1) => pixel(render({ ...scene, objects: [...scene.objects, pane(box + '.glass(' + args + ')', angle, scale)] }));
  assert.deepEqual(see('0m, 1'), pixel(clear));
  const through = see('0.3m, 1, "#ff48aa", 0.6m', 0, 2);
  for (const [c, tint] of [255, 72, 170].entries()) near(through[c], graphics.srgb(graphics.linear[pixel(clear)[c]] * graphics.linear[tint]), 0.6);
  const shifted = see('0.8m', 45);
  assert.ok(shifted[0] < 54 && shifted[2] > 84);
  assert.ok(see('0m', 45)[0] > 220);
});

// Approximate the four sample locations using a rotated grid. Keep the
// original focal length and pixel footprint for the rough refraction kernel.
// Match the framebuffer's transfer function when averaging the samples.
function covered(scene, samples, linear) {
  if (samples < 2) return render(scene);
  const view = scene.view;
  const focal = view.mode === 'perspective' ? height / (2 * Math.tan(view.size * Math.PI / 360)) : height / view.size;
  const offsets = samples === 2 ? [[-2, -2], [2, 2]] : [[1, 3], [-3, 1], [3, -1], [-1, -3]];
  const pictures = offsets.map(offset => {
    const shift = offset.map((value, axis) => (view.shift?.[axis] ?? 0) + value / (8 * focal));
    return render({ ...scene, view: { ...view, shift } });
  });
  if (linear) {
    const exposure = graphics.exposure(width, height);
    for (const picture of pictures) exposure.add(picture);
    return exposure.resolve();
  }
  return pictures[0].map((_, i) => pictures.reduce((sum, picture) => sum + picture[i], 0) / pictures.length);
}

for (const backend of ['webgl', 'webgpu']) test(backend + ' and CPU agree on tilted and curved glass, roughness, dispersion, shadows, bloom and reuse', {
  skip: !process.env.RIFFGLASS_CHROME || process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, async t => {
  const scene = display();
  const board = scene.objects[0];
  const ball = pane('sphere(1m, 36).smooth().glass(1.4m, 1.58, "#8cddff", 1m, 1, 0.9)', 25);
  const slab = pane('box(2.1m, 1.9m, 0.6m).paint("#ffffff").material(0.05, 0.4).glass(0.65m, 1.35, "#ffbd63", 0.75m, 0.82).clearcoat()', -30);
  const floor = { ...pane('sheet(16m, 16m, 2, 2).paint("#2b4067").mirroring()'), id: 'floor', position: [0, -1.1, 0] };
  const view = { ...scene.view, mode: 'perspective', size: 31, eye: [1, 1.25, 5], shift: [0.05, -0.01] };
  const studio = { ...scene.light, sunStrength: 0.17, skyStrength: 0.09, tone: 'aces', exposure: 0.77, shadows: 0.65 };
  const glow = { ...studio, bloom: { threshold: 0.65, strength: 0.12 } };
  const scenes = [
    { ...scene, objects: [board, slab] },
    { ...scene, objects: [board, ball] },
    { ...scene, objects: [board, ball], view, light: studio },
    { ...scene, objects: [board, ball], view, light: glow },
    { ...scene, objects: [board, ball, floor], view, light: glow },
    { ...scene, objects: [slab], view, light: glow },
    scene,
    { ...scene, objects: [board, slab] },
  ];
  // A separate, stricter pixel-center run isolates optics from differences
  // in how drivers cover a high-contrast edge. Check both paths in full.
  for (const antialias of [false, true]) {
    const renderer = await openOfflineBrowser(width, height, process.env.RIFFGLASS_CHROME, { antialias, renderer: backend })
      .catch(error => {
        if (backend === 'webgpu' && !process.env.RIFFGLASS_WEBGPU_TEST && error.notes?.some(note => note.includes('open a WebGPU adapter'))) return;
        throw error;
      });
    if (!renderer) return t.skip('No WebGPU adapter on this host.');
    try {
      const { samples, device } = renderer.profile;
      if (!antialias) assert.equal(samples, backend === 'webgl' ? 0 : 1);
      const images = await renderer.render(scenes);
      const limits = antialias ? [2, 0.075] : [1, 0.025];
      const measured = [];
      for (const [i, image] of images.entries()) {
        const delta = pictureDifference(decodeStill(image, width).pixels, covered(scenes[i], samples, backend === 'webgpu'));
        measured.push(delta.meanRGB.toFixed(3));
        assert.ok(delta.meanRGB < limits[0] && delta.shareOver8 < limits[1],
          `scene ${i}, ${device} MSAA ${samples}: ${JSON.stringify(delta)}`);
      }
      t.diagnostic(`${device} MSAA ${samples}, mean errors ${measured.join(', ')}`);
      assert.deepEqual(images[0], images.at(-1));
    } finally { await renderer.close(); }
  }
});

test('directional light loses the right three channel amounts through a tinted volume and stops at an opaque one', () => {
  const board = pane('box(4m, 3m, 0.1m).paint("#ffffff").at(0m, 0m, -0.05m)');
  const between = args => ({ ...pane('box(0.6m, 2m, 0.48m)' + args), position: [0.75, 0, 1], id: 'filter' });
  const sun = { toSun: [0.6, 0, 0.8], sunStrength: 1 };
  const tinted = read([board, between('.glass(0.1m, 1, "#ff9640", 0.6m)')], 4, sun);
  for (const [c, code] of [255, 150, 64].entries()) near(tinted[c], graphics.srgb(0.8 * graphics.linear[code]), 0.6);
  assert.deepEqual(read([board, between('')], 4, sun), [0, 0, 0]);
  const behind = { ...between(''), position: [1.5, 0, 2], id: 'stop' };
  assert.deepEqual(read([board, between('.glass()'), behind], 4, sun), [0, 0, 0]);
});

test('glass requires physical units and consistent settings, preserves layers, and disables cleanly', () => {
  const base = 'box(0.4m, 2m, 0.15m)';
  for (const args of ['-1m', '0.5m, 0.75', '0.2m, 1.5, "#00ffee", -0.5m', 'amount = 2',
    'dispersion = -0.1', '0m, dispersion = 0.5', '0m, tint = "#440044"']) {
    assert.throws(() => world(base + '.glass(' + args + ')'), { code: 'RG302' });
  }
  assert.throws(() => world(base + '.glass(2s)'));
  for (const methods of ['.mirroring().glass()', '.glass().mirroring()']) {
    assert.throws(() => world('sheet(1m, 1m, 2, 2)' + methods), { code: 'RG302' });
  }
  const material = world(base + '.glass().material(0, 0.4).clearcoat()')[0].material;
  near(material.glass.ior, 1.5);
  assert.equal(material.clearcoat, 1);
  assert.equal(material.roughness, 0.4);
  assert.equal(world(base + '.glass().glass(amount = 0)')[0].material.glass, undefined);
  assert.deepEqual(world(base + '.glass(amount = 0)'), world(base));
});
