import assert from 'node:assert/strict';
import test from 'node:test';
import { graphics } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';
import { traceExposure } from '../src/path-workers.mjs';
import { pathBuffer, pathSampler } from '../src/path-tracer.mjs';
import { rayScene } from '../src/ray-scene.mjs';
import { caustics } from '../src/path-caustics.mjs';
import { sunDisk } from '../src/path-sampling.mjs';
import { materialAt } from '../src/path-materials.mjs';

function item(source, z, id = 'optic', scale = 1) {
  const { declarations } = compile('main.rg', () => `const Part = ${source}`);
  const mesh = core.createEvaluator(JSON.parse(JSON.stringify([...declarations]))).evaluate('main.rg#Part');
  return { mesh, id, scale, yaw: 0, position: [0, 0, z] };
}
const ground = () => item('box(5m, 5m, 0.2m).paint("#ffffff")', -0.1, 'floor');
const glass = (args, scale = 1) => item(`box(1m, 1m, 0.1m).glass(${args})`, 1, 'pane', scale);
const sun = [0, 0, 1];
function field(objects, extra = {}, toSun = sun) {
  return {
    kind: 'scene3d', objects, background: '#000000',
    tracing: { samples: 2, bounces: 0, photons: 32768, radius: 0.06, seed: 421, denoise: false, clamp: 0, ...extra },
    view: { mode: 'perspective', size: 28, eye: [2, 0, 2], target: [0, 0, 0] },
    light: { sun: '#ffffff', toSun, sunStrength: 1, sky: '#ffffff', skyStrength: 0, exposure: 0.15 },
  };
}

test('glass, shadow and indirect paths stay bit-exact with and without WebAssembly', () => {
  const globe = item('sphere(0.38m, 30).smooth().glass(0.76m, dispersion = 0.4)', 0.5);
  const scene = field([ground(), globe], { samples: 8, bounces: 2, denoise: true, sunAngle: 3, photons: 4096 });
  const sample = accelerate => {
    const target = pathBuffer(scene, 28 * 16);
    pathSampler(scene, 28, 16, { ...graphics.rayTools(scene), accelerate }, target)(0, 28 * 16);
    return target;
  };
  const native = sample(true);
  assert.ok(native.rgb.some(c => c > 0));
  assert.deepEqual(native, sample(false));
  const short = { ...scene, tracing: { ...scene.tracing, samples: 2 } };
  assert.deepEqual(traceExposure(Array(4).fill(short), 28, 16, graphics.rayTools), native);
});

// Probe only reflected photon energy, suppressing the direct sun path.
// Positions are meter coordinates in the plane of the receiver.
function probe(scene) {
  const tools = graphics.rayTools(scene);
  const index = rayScene(scene.objects, tools.faces);
  const disk = scene.tracing.sunAngle ? sunDisk(scene.light.toSun, scene.tracing.sunAngle, tools.shader.rays.sun) : undefined;
  const grid = caustics(scene, index, tools, () => 1e-7, disk);
  const hit = {};
  return (x, y) => {
    const flux = [0, 0, 0];
    if (grid && index.cast([x, y, 0.002], [0, 0, -1], 1e-7, 0.01, hit) < 0.01) {
      grid.add(flux, [1, 1, 1], hit, [x, y, 0], materialAt(hit, sun, tools));
    }
    return flux;
  };
}
function integral(sample, pitch) {
  const sum = [0, 0, 0];
  for (let y = -1.2; y <= 1.2; y += pitch) for (let x = -1.2; x <= 1.2; x += pitch) {
    const flux = sample(x, y);
    for (let c = 0; c < 3; c++) sum[c] += flux[c] * pitch ** 2;
  }
  return sum;
}
const near = (a, b, tolerance) => assert.ok(Math.abs(a - b) < tolerance, `${a} vs ${b}`);

test('a unit pane with matched index delivers unit power, the correct absorption, and scales by area', () => {
  const clear = probe(field([ground(), glass('0.1m, 1')]));
  near(clear(0, 0)[0], 1, 0.04);
  near(integral(clear, 0.06)[1], 1, 1e-5);
  const aqua = probe(field([ground(), glass('0.2m, 1, "#00f090", 0.15m', 1.5)]));
  const total = integral(aqua, 0.06);
  for (const [c, tint] of [0, 240, 144].entries()) near(total[c], 2.25 * graphics.linear[tint], 2e-5);
});

test('oblique irradiance follows projected area and an upstream pane or blocker does not double the power', () => {
  const beam = [0.6, 0, 0.8];
  const first = glass('0.1m, 1');
  const second = { ...glass('0.1m, 1'), position: [0, 0, 1.25], id: 'other' };
  near(integral(probe(field([ground(), first, second])), 0.06)[2], 1, 0.001);
  const oblique = probe(field([ground(), first], {}, beam));
  near(oblique(-0.75, 0)[0], 0.8, 0.045);
  assert.deepEqual(oblique(0, 0), [0, 0, 0]);
  const blocked = probe(field([ground(), first, item('box(2m, 2m, 0.1m)', 2, 'roof')]));
  assert.deepEqual(blocked(0, 0), [0, 0, 0]);
  const divider = item('box(1.6m, 1.6m, 0.01m)', 0.03, 'shelf');
  const separated = probe(field([ground(), first, divider]));
  assert.deepEqual(separated(0, 0), [0, 0, 0]);
});

test('an index 1.5 sphere concentrates the transmitted beam near its paraxial focus and conserves energy', () => {
  const radius = 0.6;
  const focus = radius * 1.5 / (2 * (1.5 - 1));
  const ball = item('sphere(0.6m, 48).smooth().glass(1.2m)', focus);
  const sample = probe(field([ground(), ball], { radius: 0.03 }));
  const peak = sample(0, 0)[1];
  assert.ok(peak > 30 && peak > sample(0.15, 0)[1] * 12, `unexpected focal intensity ${peak}`);
  const total = integral(sample, 0.03)[1];
  assert.ok(total > 0.67 * Math.PI * radius ** 2 && total < Math.PI * radius ** 2, `total flux ${total}`);
  const spread = probe(field([ground(), { ...ball, position: [0, 0, focus * 2] }], { radius: 0.03 }));
  assert.ok(spread(0, 0)[1] < peak / 10);
});

test('the integrator replaces the sun connection behind glass and is independent of the camera sample count', () => {
  const scene = field([ground(), glass('0.1m, 1')]);
  const pixel = scene => {
    const surface = graphics.raster(1, 1);
    graphics.draw(surface, { ...scene, view: { ...scene.view, size: 0.01 } });
    return Array.from(surface.pixels).slice(0, 3);
  };
  const lit = pixel(scene);
  near(lit[0], graphics.srgb(0.15), 2);
  assert.deepEqual(pixel({ ...scene, tracing: { ...scene.tracing, samples: 8 } }), lit);
  assert.deepEqual(pixel(scene), lit);
  assert.deepEqual(pixel({ ...scene, light: { ...scene.light, sunStrength: 0 } }), [0, 0, 0]);
});

test('a finite sun preserves total power through a flat pane as its shadow softens', () => {
  const scene = field([ground(), glass('0.1m, 1')], { photons: 65536, radius: 0.03, sunAngle: 18 });
  const sample = probe(scene);
  const point = probe({ ...scene, tracing: { ...scene.tracing, sunAngle: 0 } });
  near(integral(sample, 0.03)[1], 1, 0.02);
  assert.ok(sample(0.59, 0)[1] > 0.04 && sample(0.59, 0)[1] < 0.4);
  near(point(0.59, 0)[1], 0, 1e-9);
});

test('a finite sun casts a penumbra with the theoretical width on a white receiver', () => {
  // The half-occluder is 1m above z=0. At an 11.421° diameter, the
  // two tangent rays are 0.2m apart on the receiver.
  const blocker = item('box(2m, 2m, 0.001m).at(-1m, 0m, 0m)', 1);
  const diameter = Math.atan(0.1) * 360 / Math.PI;
  const scene = field([ground(), blocker], { samples: 512, photons: 0, sunAngle: diameter });
  const sample = x => {
    const surface = graphics.raster(1, 1);
    graphics.draw(surface, { ...scene, view: { ...scene.view, eye: [x + 2, 0, 2], target: [x, 0, 0], size: 0.001 } });
    return graphics.linear[surface.pixels[0]] / scene.light.exposure;
  };
  near(sample(-0.11), 0, 0.001);
  near(sample(0.11), 1, 0.02);
  near(sample(0), 0.5, 0.02);
  assert.ok(sample(-0.05) > 0.1 && sample(0.05) < 0.9);
});
