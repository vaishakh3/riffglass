import assert from 'node:assert/strict';
import test from 'node:test';
import { compile } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';
import { graphics } from '../src/artifacts.mjs';
import { panelLight } from '../src/path-panels.mjs';
import { dot, length } from '../src/path-sampling.mjs';

const near = (a, b, tol = 1e-8) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);
const close = (a, b) => a.forEach((value, i) => near(value, b[i]));
const panel = { at: [0, 0, 2], right: [1, 0, 0], up: [0, 1, 0], color: '#ffffff', strength: 1 };
const white = { rgba: () => [255, 255, 255], linear: { 255: 1 } };
const origin = [0, 0, 0];

// Independent solid angle of the two triangles, from their edge vectors.
function angle(x0, x1, y0, y1, d) {
  const a = [x0, y0, d], b = [x1, y0, d], c = [x1, y1, d], e = [x0, y1, d];
  const area = (x1 - x0) * (y1 - y0) * d;
  const triangle = (a, b, c) => 2 * Math.atan2(area, length(a) * length(b) * length(c) +
    dot(a, b) * length(c) + dot(b, c) * length(a) + dot(c, a) * length(b));
  return triangle(a, b, c) + triangle(c, e, a);
}

test('a panel samples uniform solid angle, even off-axis, and agrees with a reflected path', () => {
  const light = panelLight(panel, white);
  for (const at of [origin, [0.75, -0.8, 1.99], [-2, 3, 1.6], [3, 4, -1], [2, -1, 1], [0, 0, -1e6]]) {
    const x0 = -1 - at[0], x1 = x0 + 2, y0 = -1 - at[1], y1 = y0 + 2, d = 2 - at[2];
    const omega = angle(x0, x1, y0, y1, d);
    for (let i = 0; i < 128; i++) {
      const u = (i + 0.5) / 128, v = (0.5 + i * 57 % 128) / 128;
      const { direction, distance, pdf } = light.sample(at, u, v);
      const x = direction[0] * distance, y = direction[1] * distance;
      near(length(direction), 1);
      const ray = light.hit(at, direction, 0, Infinity);
      near(ray.pdf / pdf, 1);
      near(ray.distance / distance, 1);
      assert.equal(light.hit(at, direction, 0, distance * 0.99), undefined);
      assert.equal(light.hit(at, direction, distance * 1.01, Infinity), undefined);
      if (omega > 1e-7) {
        near(omega * pdf, 1);
        near(angle(x0, x, y0, y1, d) / omega, u);
        const f = t => t / Math.hypot(d, x, t);
        near((f(y) - f(y0)) / (f(y1) - f(y0)), v);
      } else {
        near((x - x0) / 2, u);
        near((y - y0) / 2, v);
        near(pdf * 4 * d / distance ** 3, 1);
      }
    }
  }
  assert.equal(light.sample([0, 0, 3], 0.1, 0.3), undefined);
  assert.equal(light.hit([0, 0, 3], [0, 0, -1], 0, Infinity), undefined);
  assert.equal(light.hit(origin, [1, 0, 0], 0, Infinity), undefined);
});

const matte = { kind: 'box', size: [8, 8, 0.05], center: [0, 0, -0.025], color: '#ffffff' };
const dark = { toSun: [0, 0, 1], sun: '#ffffff', sunStrength: 0, sky: '#ffffff', skyStrength: 0 };
function frame(parts, panels, traced = true) {
  const view = { mode: 'orthographic', eye: [0, 0, 1], target: origin, size: 0.001 };
  return { kind: 'scene3d', view, background: '#031423', light: { ...dark, panels },
    objects: parts.map((part, i) => ({ id: String(i), mesh: [part], position: origin, scale: 1, yaw: 0 })),
    ...(traced && { tracing: { samples: 512, seed: 212, bounces: 0, denoise: false, clamp: 0 } }) };
}
function pixel(scene) {
  const target = graphics.raster(1, 1);
  graphics.draw(target, scene);
  return Array.from(target.pixels.slice(0, 3));
}
const linear = value => ((value / 255 + 0.055) / 1.055) ** 2.4;
const expected = 4 / Math.PI / Math.sqrt(5) * Math.atan(1 / Math.sqrt(5));
const reversed = { ...panel, up: [0, -1, 0] };

test('the traced panel gives the projected Lambertian energy once, with shadows and a one-sided emission', () => {
  near(linear(pixel(frame([matte], [panel]))[0]), expected, 0.005);
  assert.deepEqual(pixel(frame([matte], [reversed])), [0, 0, 0]);
  const red = { ...panel, color: '#ff0000' };
  const fill = { ...panel, color: '#0000ff', strength: 2 };
  const [r, g, b] = pixel(frame([matte], [red, fill]));
  near(linear(r), expected, 0.005);
  near(g, 0);
  near(linear(b), 2 * expected, 0.008);
  const shutter = { ...matte, center: [0, 0, 1.4] };
  assert.deepEqual(pixel(frame([matte, shutter], [panel])), [0, 0, 0]);
  // No geometry is placed in front of the lens.
  assert.deepEqual(pixel(frame([], [{ ...reversed, at: [0, 0, 0.5] }])), [3, 20, 35]);
});

test('a polished reflection can see a softbox at the last bounce', () => {
  const mirror = { ...matte, material: { metallic: 1, roughness: 0.045, emissive: '#000000' } };
  const light = { ...panel, color: '#00ff00', strength: 0.4 };
  const [r, g, b] = pixel(frame([mirror], [light]));
  assert.deepEqual([r, b], [0, 0]);
  near(linear(g), 0.4, 0.008);
});

const program = `
const zero = point3(0m, 0m, 0m)
const eye = point3(0m, 0m, 6m)
const camera = perspective(eye, zero)
const stage = scene3d([object3d("block", box(1m, 1m, 1m), zero)], camera)
    .lit(point3(0m, 2m, 3m)).withPanel(eye, zero, 2m, 1m, roll = 90deg)
const shot = sceneShot(stage, 1s)
`;
function film(clips) {
  const { declarations } = compile('main.rg', () => program + `video Light { sequence [${clips}] }`);
  return core.timeline(core.createEvaluator([...declarations]).evaluate('main.rg#Light'));
}
test('panel axes roll around the aim and clip lights use the final view without changing the stage', () => {
  const movie = film(`shot.withPanel(zero, point3(0m, 0m, -1m), 3m, 2m, "#ffaa00", 5, space = "camera")
    .withView(camera.rolled(-90deg)), shot`);
  const [world, local] = movie.sample(core.decimal(0.5)).light.panels;
  close(world.right, [0, 1, 0]);
  close(world.up, [-0.5, 0, 0]);
  close(local.at, [0, 0, 6]);
  close(local.right, [0, -1.5, 0]);
  close(local.up, [1, 0, 0]);
  assert.equal(local.color, '#ffaa00');
  assert.equal(local.strength, 5);
  assert.equal(local.space, undefined);
  assert.deepEqual(movie.sample(core.decimal(1.5)).light.panels, [world]);
});
test('panels reject degenerate shapes, bad parameters and a fifth combined light', () => {
  for (const parameters of ['eye, eye, 2m, 1m', 'eye, zero, 0m, 1m', 'eye, zero, 1m, 1001m',
    'eye, zero, 1m, 1m, "white"', 'eye, zero, 1m, 1m, strength = -1', 'eye, zero, 1m, 1m, space = "screen"']) {
    assert.throws(() => film(`shot.withPanel(${parameters})`).sample(core.decimal(0)), { code: 'RG308' });
  }
  assert.throws(() => film('shot' + '.withPanel(eye, zero, 2m, 1m)'.repeat(4)).sample(core.decimal(0)), /four rectangular lights/);
});

test('the raster cosine integral gives exact diffuse light and the fitted mirror retains its color', () => {
  near(linear(pixel(frame([matte], [panel], false))[0]), expected, 0.005);
  const mirror = { ...matte, material: { metallic: 1, roughness: 0.045, emissive: '#000000' } };
  const green = { ...panel, color: '#00ff00', strength: 0.4 };
  const [r, g, b] = pixel(frame([mirror], [green], false));
  assert.deepEqual([r, b], [0, 0]);
  near(linear(g), 0.4, 0.008);
  assert.deepEqual(pixel(frame([matte], [reversed], false)), [0, 0, 0]);
  assert.equal(graphics.panels.data().byteLength, 16384);
});

const shift = `.withPanelTrack([
  panelKey(0s, eye, zero, 2m, 1m, "#ff0000"),
  panelKey(1s, point3(2m, 0m, 6m), point3(2m, 0m, 0m), 4m, 3m, "#0000ff", 3, 90deg, "linear")
])`;
test('a moving softbox follows source time through cuts and speed changes and mixes radiance before quantization', () => {
  const original = film('shot' + shift);
  const sampled = (movie, t) => movie.sample(core.decimal(t)).light.panels[1];
  const middle = sampled(original, 0.5);
  close(middle.at, [1, 0, 6]);
  close(middle.right, [1.5 * Math.SQRT1_2, 1.5 * Math.SQRT1_2, 0]);
  close(middle.up, [-Math.SQRT1_2, Math.SQRT1_2, 0]);
  close(middle.radiance, [0.5, 0, 1.5]);
  close(graphics.panels.uniforms([middle], graphics.linear).slice(12, 15), middle.radiance);
  close(panelLight(middle, white).sample(origin, 0.5, 0.5).radiance, middle.radiance);
  const cut = film('shot' + shift + '.trim(250ms, 750ms).retime(2), shot');
  for (const t of [0.125, 0.2, 0, 0.1, 0.125]) {
    assert.deepEqual(sampled(cut, t), sampled(original, 0.25 + t * 2));
  }
  assert.equal(sampled(cut, 0.25), undefined);
  const local = film('shot.trim(250ms, 750ms)' + shift);
  assert.deepEqual(sampled(local, 0), sampled(original, 0));
  assert.deepEqual(sampled(local, 0.25), sampled(original, 0.25));
  const nested = film('shot.retime(2).trim(50ms, 450ms).retime(1, 2).trim(100ms, 700ms)' + shift + '.retime(2)');
  assert.deepEqual(sampled(nested, 0), sampled(original, 0));
  assert.deepEqual(sampled(nested, 0.125), sampled(original, 0.25));
});

test('interpolated panel axes stay orthogonal across an upside-down turn, even when the aim crosses the source', () => {
  const movie = film(`shot.withPanelTrack([
    panelKey(100ms, eye, zero, 2m, 1m),
    panelKey(900ms, eye, point3(0m, 0m, 8m), 2m, 1m)
  ], "target").withView(camera.rolled(30deg))`);
  for (const t of [0, 0.1, 0.249, 0.5, 0.7, 0.901]) {
    const light = movie.sample(core.decimal(t)).light.panels[1];
    near(dot(light.right, light.up), 0);
    near(length(light.right), 1);
    near(length(light.up), 0.5);
    assert.ok(light.at.every(Number.isFinite));
  }
  assert.throws(() => film('shot' + shift.replace('1s, point3', '0s, point3')), /increasing times/);
  assert.throws(() => film('shot' + shift.replace('90deg, "linear"', '90deg, "fast"')), /Panel easing/);
  assert.throws(() => film('shot' + shift.replace('0s, eye', '-10ms, eye')), /nonnegative/);
});

test('a dark panel cue preserves neighboring light samples after trimming, retiming and a bounce', () => {
  const stage = opacity => `
const origin = point3(0m, 0m, 0m)
const eye = point3(0m, 0m, 4m)
const wall = object3d("wall", box(4m, 4m, 0.1m), point3(0m, 0m, -0.05m))
const block = object3d("block", box(0.41m, 1.1m, 0.7m).opacity(${opacity}), point3(0.08m, 0m, 0.35m))
const set = scene3d([wall, block], orthographic(eye, origin, 2m))
    .lit(eye, sunStrength = 0, skyStrength = 0)
const lamp = point3(0m, 0m, 2m)
`;
  const key = '.withPanel(point3(1m, 0.6m, 1.18m), point3(1m, 0.6m, 0m), 2.4m, 2.2m, "#fffeda", 1.5)';
  const fill = `.withPanelTrack([
      panelKey(250ms, lamp, origin, 1m, 1m, "#000000", 0),
      panelKey(500ms, lamp, origin, 1m, 1m, "#000000", 1),
      panelKey(750ms, lamp, origin, 1m, 1m, "#ffffff", 1)
  ])`;
  // Switching a trailing panel also changes the stride of compacted
  // samples on the next bounce, even when the first bounce stays fixed.
  for (const lights of [fill + key, key + fill]) for (const opacity of [1, 0.45]) {
    const clip = `sceneShot(set, 1s)${lights}.trim(250ms, 750ms).retime(2).pathTraced(4, 1, seed = 7)`;
    const { declarations } = compile('main.rg', () => stage(opacity) + `video Pulse { sequence [${clip}] }`);
    const movie = core.timeline(core.createEvaluator([...declarations]).evaluate('main.rg#Pulse'));
    const at = time => {
      const target = graphics.raster(20, 12);
      graphics.draw(target, movie.sample(core.decimal(time)));
      return target.pixels;
    };
    const off = at(0);
    assert.deepEqual(at(0.125), off);
    assert.notDeepEqual(at(0.2), off);
  }
});

test('panel projection preserves callback coordinates and recurrent lighting', () => {
  const lights = [panel, { ...panel, at: [-0.8, 0.5, 1.7] }];
  const shade = graphics.panels.prepare(lights, white.linear);
  const normal = [0.96, 0, 0.28], eye = [0, 0, 1];
  const diffuse = [0.75, 0.47, 0.67], base = [0.04, 0.19, 0.43];
  function sample(light, point = origin, rough = 0.37) {
    const color = [0, 0, 0];
    light(color, point, normal, eye, diffuse, base, rough);
    return color;
  }
  // One panel crosses the horizon here. A visibility query may inspect
  // its corners after the specular transform or shade another point.
  const snapshots = [];
  let nested = false;
  const visible = graphics.panels.prepare(lights, white.linear, (point, x, y, n, corners) => {
    snapshots.push([corners, corners.map(c => c.slice())]);
    if (!nested) {
      nested = true;
      assert.deepEqual(sample(visible, [0.2, 0.1, -0.4], 0.85), sample(shade, [0.2, 0.1, -0.4], 0.85));
      nested = false;
    }
    return 1;
  });
  const first = sample(shade);
  assert.ok(first.every(x => x > 0));
  assert.deepEqual(sample(visible), first);
  assert.deepEqual(sample(shade), first);
  assert.ok(snapshots.length >= 2);
  for (const [corners, saved] of snapshots) assert.deepEqual(corners, saved);
});
