import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { core } from '../src/project.mjs';
import { createGraphics } from '../src/graphics.mjs';
import { createStageRenderer } from '../src/stage-gl.mjs';

const graphics = createGraphics();
const box = (size, color = '#ffffff', center = [0, 0, 0]) => [{ kind: 'box', size, color, center }];
const object = (mesh, position, yaw = 0, scale = 1) => ({ mesh, position, yaw, scale });
const eye = [0, 0, 6], target = [0, 0, 0];
const orthographic = { mode: 'orthographic', eye, target, size: 4 };
const perspective = { ...orthographic, mode: 'perspective', size: 40 };

test('rotated bounds agree with a corner oracle for orthographic, shifted, pitched and reflected views', () => {
  let seed = 462;
  const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32;
  const mesh = box([2.8, 0.2, 0.7], '#fff000', [3, -1, 0.7]);
  const corners = graphics.faces(mesh[0]).flatMap(face => face.points);
  for (const view of [orthographic, perspective, { ...perspective, eye: [2, -3, 7], shift: [-0.3, 0.09] },
    { ...perspective, eye: [0, 8, 0], shift: [0.06, -0.07] }, { ...perspective, roll: 41 }, { ...orthographic, roll: -62 }]) {
    const aspect = 0.45 + random() * 2;
    for (const reflect of [true, false]) {
      const basis = graphics.cameraBasis(view);
      if (reflect) for (const axis of Object.values(basis)) axis[1] *= -1;
      const inView = graphics.frustum(view, aspect, basis);
      for (let i = 0; i < 300; i++) {
        const item = object(mesh, [0, 1, 2].map(() => 24 * random() - 12), 720 * random(), 3 * random() + 0.01);
        const orientation = new Quaternion().setFromAxisAngle(new Vector3(random(), random(), random()).normalize(), random() * 6.28);
        if (i % 2) item.spin = orientation.toArray();
        const angle = item.yaw * Math.PI / 180;
        const s = Math.sin(angle), c = Math.cos(angle);
        const margins = corners.map(([x, y, z]) => {
          if (item.spin) [x, y, z] = new Vector3(x, y, z).applyQuaternion(orientation).toArray();
          const delta = [x * c + z * s, y, z * c - x * s].map((v, k) => v * item.scale + item.position[k] - view.eye[k]);
          const project = axis => axis.reduce((sum, v, k) => sum + v * delta[k], 0);
          const depth = project(basis.forward);
          const h = view.mode === 'perspective' ? depth * Math.tan(view.size * Math.PI / 360) : view.size / 2;
          const u = project(basis.right) + (view.shift?.[0] ?? 0) * depth;
          const v = project(basis.up) + (view.shift?.[1] ?? 0) * depth;
          return [depth - 0.05, 50000 - depth, h * aspect + u, h * aspect - u, h + v, h - v];
        });
        const minimum = Math.min(...margins[0].map((_, k) => Math.max(...margins.map(p => p[k]))));
        if (Math.abs(minimum) > 0.001) assert.equal(inView(item), minimum > 0);
      }
    }
  }
  const visible = graphics.frustum(orthographic, 1);
  assert.ok(visible(object(box([6, 6, 1]), target)), 'a box can cover the view without having any visible corners');
  assert.ok(visible(object(box([1, 1, 1]), [2.5, 0, 0])), 'touching the viewport is a conservative hit');
  assert.ok(!visible(object(box([1, 1, 1]), [0, 0, -50001])));
  assert.ok(!visible(object(box([1, 1, 1]), [0, 0, 7])));
});

test('dense block culling keeps exact per-object order after camera and pose changes', () => {
  const mesh = box([2.8, 0.2, 0.7], '#ff0000', [3, -1, 0.7]);
  const objects = Array.from({ length: 527 }, (_, i) =>
    object(mesh, [(i % 16 - 8) * 0.18, 0.5, Math.floor(i / 16) - 20], i * 37, 0.17 + i % 7 * 0.08));
  const check = (inView, single) => {
    const blocks = inView.blocks(objects);
    if (single !== undefined) assert.equal(blocks.single, single);
    const expected = objects.filter(inView);
    assert.equal(blocks.kept.length, expected.length);
    expected.forEach((o, i) => assert.equal(blocks.kept[i], o));
  };
  const front = graphics.frustum(perspective, 16 / 9);
  assert.equal(front.blocks(objects.slice(0, 256)), undefined);
  check(front, true);
  for (const view of [orthographic, perspective, { ...perspective, roll: 21, shift: [0.18, -0.3] }]) {
    const basis = graphics.cameraBasis(view);
    for (const axis of Object.values(basis)) axis[1] *= -1;
    for (const aspect of [0.45, 2]) check(graphics.frustum(view, aspect, basis));
  }
  objects[295].position[0] = 4;
  objects[295].scale = 1.4;
  objects[295].yaw = 179;
  check(front, true);
  objects[200].spin = [0, 0.6, 0, 0.8];
  objects[201].mesh = box([3, 3, 3]);
  objects[202].skinBox = { center: [20, 0, -1], half: [1, 1, 1] };
  check(front, false);
  // The float32 tolerance matters even to a block just outside the viewport.
  const far = graphics.frustum({ ...orthographic, eye: [8e6, 0, 6], target: [8e6, 0, 0] }, 1);
  const cube = box([1, 1, 1]);
  for (let i = 0; i < objects.length; i++) objects[i] = object(cube, [8e6 + (i < 256 ? 12 : 120), 0, 0]);
  assert.equal(objects.filter(far).length, 256);
  check(far);
  objects.reverse();
  check(far);
});

function shadowScene() {
  const wall = box([5, 5, 0.2]);
  const caster = box([0.7, 1.2, 0.8], '#ff0000');
  const objects = [object(wall, [0, 0, -2]), object(caster, [3, 0, 1])];
  const light = { toSun: [Math.SQRT1_2, 0, Math.SQRT1_2], sun: '#ffffff', sky: '#ffffff', sunStrength: 1, skyStrength: 0.1, shadows: 1 };
  return { kind: 'scene3d', view: orthographic, light, objects, background: '#0a0b0c' };
}

test('a contiguous caster range selects a buffer offset and gaps compact in order', () => {
  const shared = { keep: true };
  const poses = [{}, shared, { dynamic: true }, shared, {}, shared];
  const visible = item => item.keep;
  const first = poses.slice(0, 5);
  const run = graphics.shadowRange(first, visible);
  assert.equal(run.poses, first);
  assert.equal(run.from, 1);
  assert.equal(run.count, 3);
  const sparse = graphics.shadowRange(poses, visible);
  assert.deepEqual(sparse, { poses: [shared, { dynamic: true }, shared, shared], from: 0, count: 4 });
  assert.equal(graphics.shadowRange([{}, {}], visible), undefined);
});

test('light volumes retain far sunward casters, posed limbs and objects straddling cube faces', () => {
  const stage = shadowScene();
  const far = box([1, 1, 1]);
  stage.objects.push(object(far, [350, -42, 0]));
  const sun = graphics.shadowFrame(stage);
  const lit = graphics.shadowFrustum(sun, sun.focus);
  assert.equal(lit(object(far, [95, 0, 95])), true);
  assert.equal(lit(object(far, [0, 24, 0])), false);
  assert.equal(lit({ ...object(far, [0, 24, 0]), skinBox: { center: [0, -20, 0], half: [1, 1, 1] } }), true);
  const lamps = graphics.lampFrames({ at: [0, 0, 0], reach: 10 });
  const hit = lamps.map(frame => graphics.shadowFrustum(frame));
  assert.deepEqual(hit.map(fn => fn(object(far, [4, 0, 0]))), [true, false, false, false, false, false]);
  assert.equal(hit.filter(fn => fn(object(far, [4, 4, 4]))).length, 3);
  assert.equal(hit.filter(fn => fn(object(far, [0, 0, 0]))).length, 6);
  assert.ok(hit.every(fn => !fn(object(far, [0, 0, 11]))));
});

test('a culled caster still shadows the visible wall in the software renderer', () => {
  const scene = shadowScene();
  const frame = graphics.raster(80, 80);
  const at = () => frame.pixels[(40 * 80 + 40) * 4];
  assert.equal(graphics.frustum(scene.view, 1)(scene.objects[1]), false);
  graphics.draw(frame, scene);
  const dark = at();
  scene.objects.pop();
  graphics.draw(frame, scene);
  assert.ok(at() > dark + 70);
});

test('instance uploads use the float32 transforms seen by the GPU', () => {
  const instance = object(box([1, 1, 1]), [0.3, 1, 0], 42);
  const buffer = new Float32Array(6);
  assert.equal(graphics.stageInstances([instance], buffer), true);
  assert.equal(graphics.stageInstances([instance], buffer), false);
  instance.position[0] += 1e-10;
  assert.equal(graphics.stageInstances([instance], buffer), false);
  instance.yaw += 1;
  assert.equal(graphics.stageInstances([instance], buffer), true);
});

async function browserScene(t) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, args: ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addScriptTag({ content: `const graphics = (${createGraphics})(); const stage = ${createStageRenderer};` });
  return page;
}

const browser = { skip: !process.env.RIFFGLASS_CHROME, timeout: 180_000 };

test('offscreen casters, mixed batches, near clipping and more than 64 visible meshes match unculled WebGL', browser, async t => {
  const page = await browserScene(t);
  const results = await page.evaluate(scene => {
    const draw = (graphics, cull) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 96, height: 96 });
      const renderer = stage(canvas, cull ? graphics : { ...graphics, frustum: () => () => true, shadowFrustum: () => () => true });
      const { gl } = renderer;
      return frame => {
        renderer.render(frame);
        const pixels = new Uint8Array(96 * 96 * 4);
        gl.readPixels(0, 0, 96, 96, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        if (gl.getError()) throw new Error('WebGL error');
        return { pixels, stats: renderer.stats() };
      };
    };
    const fast = draw(graphics, true), full = draw(graphics, false);
    const output = [];
    const compare = frame => {
      const { pixels, stats } = fast(frame);
      const control = full(frame);
      output.push({ ...stats, different: pixels.filter((p, i) => p !== control.pixels[i]).length,
        middle: pixels[(48 * 96 + 48) * 4], controlTriangles: control.stats.triangles,
        fullShadows: control.stats.shadowTriangles });
    };
    compare(scene);
    const [wall, red] = scene.objects;
    const glass = [{ ...red.mesh[0], color: '#0033cc', opacity: 0.4 }];
    const objects = [wall, red, { ...red, position: [0.4, 0.2, 0] },
      ...[-5, -0.7, 0.7, 8].map(x => ({ ...red, mesh: glass, position: [x, 0, 2] }))];
    const mixed = { ...scene, objects };
    compare(mixed);
    const unlit = { ...mixed, light: undefined };
    compare(unlit);
    compare(unlit);
    const view = { ...scene.view, mode: 'perspective', size: 40, shift: [-0.65, 0.15] };
    compare({ ...unlit, view });
    compare({ ...unlit, view: { ...view, eye: [0, 0, 0.05], target: [0, 0, -5] } });
    compare({ ...unlit, objects: [red] });
    compare({ ...unlit, objects: Array.from({ length: 81 }, (_, i) => ({
      ...red, mesh: [{ ...red.mesh[0] }], position: [(i % 9 - 4) * 0.44, (Math.floor(i / 9) - 4) * 0.44, 0], scale: 0.29,
    })) });
    const reef = { ...mixed, light: { ...mixed.light, shadowMaps: { size: 512, levels: 3 },
      lamps: [{ at: [2, 1, 2], reach: 10, strength: 6, color: '#fffbd1', shadows: 0.71 }] },
      objects: objects.concat(...Array.from({ length: 72 }, (_, i) => ({
        ...red, mesh: i % 3 ? red.mesh : glass,
        position: [88 * Math.sin(i * 0.39), i - 36, 90 * Math.cos(i * 0.39)],
      }))) };
    compare(reef);
    reef.objects[1].position = [-1, 0, 0];
    compare(reef);
    reef.objects[1].position = [3, 0, 1];
    compare(reef);
    return output;
  }, shadowScene());
  for (const view of results) assert.equal(view.different, 0, JSON.stringify(view));
  assert.equal(results[0].culled, 1);
  assert.equal(results[0].shadowTriangles, 24);
  assert.ok(results[0].middle < 130);
  assert.equal(results[1].culled, 3);
  assert.ok(results[1].triangles < results[1].controlTriangles);
  assert.equal(results[3].uploads, 0);
  assert.equal(results[6].calls, 0);
  assert.equal(results[7].calls, 81);
  for (const frame of results.slice(8)) {
    assert.equal(frame.shadowMaps, 9);
    assert.ok(frame.shadowTriangles < frame.fullShadows * 0.4, JSON.stringify(frame));
  }
});

test('a software lens with reused sun and spot shadows equals freshly painted subviews', () => {
  const scene = shadowScene();
  scene.light.lamps = [{ at: [2, 2, 1], toward: [-0.6, 0, -0.8], color: '#ffffff', strength: 4, reach: 12, angle: 25, soft: 0.3, shadows: 1 }];
  scene.view = { ...perspective, lens: { samples: 5, aperture: 0.08, focus: 7, raw: true } };
  const frame = graphics.raster(48, 48);
  const accumulated = graphics.exposure(48, 48);
  for (const view of graphics.apertureViews(scene.view)) {
    graphics.draw(frame, { ...scene, view });
    accumulated.add(frame.pixels);
  }
  graphics.draw(frame, scene);
  assert.deepEqual(frame.pixels, accumulated.resolve());
});

test('cached sun and lamp maps follow changes in geometry, poses, lighting and cascades', browser, async t => {
  const page = await browserScene(t);
  const results = await page.evaluate(scene => {
    const make = () => stage(Object.assign(document.createElement('canvas'), { width: 96, height: 96 }), graphics);
    const fast = make(), cold = make();
    const read = (renderer, frame) => {
      renderer.render(frame);
      const { gl } = renderer;
      const pixels = new Uint8Array(96 * 96 * 4);
      gl.readPixels(0, 0, 96, 96, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      if (gl.getError()) throw new Error('WebGL error');
      return pixels;
    };
    const results = [];
    const compare = label => {
      const pixels = read(fast, scene);
      // Cloning makes every mesh new, forcing all shadow targets to be refreshed.
      const control = read(cold, structuredClone(scene));
      results.push({ label, ...fast.stats(), different: pixels.filter((p, i) => p !== control[i]).length,
        sum: pixels.reduce((sum, value) => sum + value, 0) });
    };
    const caster = scene.objects[1];
    const lamp = { at: [4, 0, 2], toward: [-Math.SQRT1_2, 0, -Math.SQRT1_2], color: '#ff8844',
      strength: 9, reach: 12, angle: 27, soft: 0.3, shadows: 1 };
    scene.light.lamps = [lamp];
    compare('first');
    scene.view.eye[2] += 0.01;
    compare('same fit');
    scene.light.skyStrength += 0.1;
    lamp.shadows = 0.6;
    compare('shading');
    lamp.at[1]++;
    compare('lamp move');
    scene.light.toSun = [0.6, 0, 0.8];
    compare('sun move');
    caster.position[0] += 0.1;
    compare('caster moved in place');
    caster.mesh = [{ ...caster.mesh[0], opacity: 0.35 }];
    scene.light.bloom = { threshold: 0.6, strength: 0.1 };
    compare('veil');
    compare('veil after bloom');
    caster.mesh = [{ ...caster.mesh[0], opacity: 0.85 }];
    compare('new opacity');
    caster.scale = 1.1;
    compare('scale');
    caster.yaw = -25;
    compare('turn');
    scene.objects.push({ ...caster, position: [120, 1, 0], mesh: scene.objects[0].mesh });
    compare('two extra sun maps');
    scene.view.target[0] += 0.65;
    compare('moving target');
    scene.light.shadowMaps = { size: 512, levels: 3 };
    compare('smaller map budget');
    scene.light.shadowMaps.levels = 1;
    compare('keep only the whole map');
    scene.light.shadowMaps.levels = 2;
    compare('restore a fine layer');
    scene.light.shadowMaps.size = 1024;
    compare('double size');
    scene.light.shadowMaps.size = 256;
    compare('quarter size');
    compare('reuse after resizing');
    fast.dispose();
    cold.dispose();
    return results;
  }, shadowScene());
  for (const frame of results) assert.equal(frame.different, 0, JSON.stringify(frame));
  assert.deepEqual(results.map(frame => [frame.shadowMaps, frame.reusedShadowMaps]), [
    [2, 0], [0, 2], [0, 2], [1, 1], [1, 1], [2, 0], [2, 0], [0, 2], [2, 0], [2, 0], [2, 0], [4, 0], [2, 2],
    [3, 1], [0, 2], [1, 2], [2, 1], [2, 1], [0, 3],
  ]);
  assert.equal(results[1].shadowCalls, 0);
  assert.equal(results[1].uploads, 0);
  assert.ok(results[0].shadowCalls > 0 && results[6].shadowCalls > 0);
  assert.ok(results[7].sum > results[8].sum, 'a denser veil darkens its shadow');
});

test('vertex lighting agrees with per-pixel diffuse shading on both sides of shader changes', browser, async t => {
  const page = await browserScene(t);
  const results = await page.evaluate(scene => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 128, height: 96 });
    const renderer = stage(canvas, graphics);
    const { gl } = renderer;
    const render = frame => {
      renderer.render(frame);
      const pixels = new Uint8Array(canvas.width * canvas.height * 4);
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      if (gl.getError()) throw new Error('WebGL error');
      return pixels;
    };
    const dark = { color: '#fc5d11', strength: 0, at: [3, 4, 1], reach: 8 };
    scene.objects.push({ ...scene.objects[1], position: [0.6, 0, 0], yaw: -38 });
    const results = [];
    for (const mode of ['perspective', 'orthographic']) {
      for (const shadows of [0, 0.8]) {
        for (const tone of ['none', 'aces', 'neutral']) {
          const view = { ...scene.view, mode, size: mode === 'perspective' ? 45 : 5 };
          const light = { ...scene.light, tone, shadows, sky: '#abdcea', sun: '#ff9838', ground: '#ff8734',
            fog: { color: '#23384e', start: 1, end: 11, space: 'display', falloff: 'smooth' } };
          const frame = { ...scene, view, light };
          const fast = render(frame);
          // A zero-strength lamp selects the per-fragment path with identical lighting.
          const full = render({ ...frame, light: { ...light, lamps: [dark] } });
          const again = render(frame);
          const error = fast.reduce((sum, p, i) => sum + Math.abs(full[i] - p), 0);
          results.push({ mode, shadows, tone, mean: error / (canvas.width * canvas.height * 3),
            stable: fast.every((p, i) => p === again[i]) });
        }
      }
    }
    return results;
  }, shadowScene());
  for (const result of results) assert.ok(result.stable && result.mean < 0.08, JSON.stringify(result));
});

test('spinning instances keep one mesh across transparent draws and invalidate sun and lamp shadows', browser, async t => {
  const page = await browserScene(t);
  const wall = box([7, 5, 0.2]);
  const mesh = [...box([0.32, 0.9, 0.31], '#c77741', [0.09, 0.23, 0]), {
    ...box([0.42, 0.48, 0.4], '#35f9f4', [0.12, 0.7, 0])[0], opacity: 0.48,
  }];
  const nodes = Array.from({ length: 5 }, (_, i) => ({
    id: 'post-' + i, mesh, pose: { position: [i - 2, -0.23, (i % 2) - 1], yaw: 23 * i, scale: 1 },
    ...(i % 2 && { tumble: { pitch: 30 + i * 5, roll: 90 - i * 12 } }),
  }));
  const { view, background, light } = shadowScene();
  view.size = 4.9;
  light.lamps = [{ at: [2, 2, 2], toward: [0, -Math.SQRT1_2, -Math.SQRT1_2], color: '#eeeeff',
    strength: 2.2, reach: 10, angle: 32, soft: 0.15, shadows: 0.85 }];
  nodes.push({ id: 'wall', mesh: wall, pose: { position: [0, 0, -2], yaw: 0, scale: 1 } });
  const frames = [null, 0, 0.5, 0.5, 1, null].map(time => {
    const stage = { view, background, light, nodes: time === null ? nodes.map(({ tumble, ...node }) => node) : nodes };
    const scene = core.sampleScene(stage, core.decimal(time ?? 0));
    return { control: scene.objects.map(o => o.mesh), poses: scene.objects.map(({ id, position, yaw, scale, instance }) =>
      ({ id, position, yaw, scale, spin: instance?.spin })) };
  });
  const report = await page.evaluate(({ frames, view, background, light, mesh, wall }) => {
    const draw = renderer => objects => {
      renderer.render({ view, background, light, objects });
      const { gl } = renderer;
      const pixels = new Uint8Array(192 * 144 * 4);
      gl.readPixels(0, 0, 192, 144, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      if (gl.getError()) throw new Error('WebGL error');
      return pixels;
    };
    const make = () => stage(Object.assign(document.createElement('canvas'), { width: 192, height: 144 }), graphics);
    const fast = make(), slow = make();
    const results = frames.map(({ control, poses }) => {
      const actual = draw(fast)(poses.map(o => ({ ...o, mesh: o.id === 'wall' ? wall : mesh })));
      const expected = draw(slow)(poses.map(({ spin, ...pose }, i) => ({ ...pose, mesh: control[i] })));
      const mean = actual.reduce((sum, value, i) => sum + Math.abs(value - expected[i]), 0) / (192 * 144 * 3);
      return { ...fast.stats(), mean };
    });
    fast.dispose();
    slow.dispose();
    return results;
  }, { frames, view, background, light, mesh, wall });
  for (const frame of report) assert.ok(frame.mean < 0.15, JSON.stringify(frame));
  assert.deepEqual(report.map(r => r.shadowMaps), [2, 2, 2, 0, 2, 2]);
  assert.equal(report[2].uploadedBytes, 5 * 40);
  assert.equal(report[3].uploadedBytes, 0);
  assert.equal(report[0].uploadedBytes, 6 * 24);
  assert.equal(report[1].shadowCalls, report[0].shadowCalls);
});
