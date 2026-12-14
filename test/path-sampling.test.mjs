import assert from 'node:assert/strict';
import test from 'node:test';
import { createGraphics } from '../src/graphics.mjs';
import { along, camera, cosine, dot, length, reflection, samples, unitVector } from '../src/path-sampling.mjs';

const close = (a, b, tolerance = 1e-10) => assert.ok(Math.abs(a - b) < tolerance, `${a} vs ${b}`);
const sequence = samples({ seed: 9293, samples: 1024, bounces: 12 });
test('pixel, pupil, lighting and bounce samples have stable independent stratification', () => {
  const study = (pixel, lane) => Array.from({ length: 1024 }, (_, i) => {
    sequence.begin(pixel, i);
    return sequence.pair(lane);
  });
  const a = study(7, 0);
  assert.notDeepEqual(a, study(8, 0));
  assert.notDeepEqual(a, study(7, 1));
  assert.deepEqual(a, study(7, 0));
  for (const lane of [0, 1, 8, 66]) {
    const points = study(422, lane);
    for (const axis of [0, 1]) {
      assert.equal(new Set(points.map(p => Math.floor(p[axis] * 1024))).size, 1024);
      assert.ok(points.every(point => point[axis] >= 0 && point[axis] < 1));
    }
  }
});
test('sampling a round or polygonal pupil preserves a rolled off-axis focus plane', () => {
  const graphics = createGraphics();
  for (const blades of [0, 3, 8]) {
    const view = { eye: [5, 2, 3], target: [0, -2, 0], mode: 'perspective', size: 55, roll: 25, shift: [0.08, -0.03] };
    const basis = graphics.cameraBasis(view);
    const focus = 2.02, aperture = 0.43;
    const pin = camera(view, basis, 160, 90);
    const pupil = camera({ ...view, lens: { blades, aperture, focus } }, basis, 160, 90);
    const intersection = ({ origin, direction }) => along(origin, direction, focus / dot(basis.forward, direction));
    for (let i = 0; i < 128; i++) {
      sequence.begin(0, i);
      const ray = pupil(15, 60, sequence);
      const spot = intersection(ray);
      const pinSpot = intersection(pin(15, 60, sequence));
      for (let channel = 0; channel < 3; channel++) close(spot[channel], pinSpot[channel]);
      assert.ok(length(ray.origin.map((x, j) => x - view.eye[j])) < aperture / 2);
    }
  }
});
test('cosine and visible GGX normals work at grazing incidence and both poles', () => {
  for (const n of [[0, 0, 1], [0, 0, -1], [0, 1, 0], unitVector([-1, 3, -20])]) {
    const eye = unitVector([1, 0.3, 0].map((v, i) => v + n[i]));
    let sum = 0;
    for (let i = 0; i < 1024; i++) {
      sequence.begin(4, i);
      const [u, v] = sequence.pair(2);
      const matte = cosine(n, u, v);
      close(length(matte), 1);
      assert.ok(dot(n, matte) > 0);
      sum += dot(n, matte);
      for (const roughness of [0.045, 0.22, 1]) {
        const ray = reflection(n, eye, roughness ** 2, u, v);
        close(length(ray), 1);
        assert.ok(dot(ray, n) + dot(eye, n) >= 0);
      }
    }
    close(sum / 1024, 2 / 3, 0.001);
  }
});

test('BSDF and visible-normal sampling agree on reflected power for matte, metal, paint, clearcoat and iridescence', async () => {
  const { finish, scatter, response } = await import('../src/path-materials.mjs');
  const z = [0, 0, 1];
  for (const [metal, rough, coat, iridescence] of [
    [0, 0, 0], [0.0, 0.45, 1], [0.25, 0.72, 0.4], [1, 0.44, 0], [1, 0.99, 0.6],
    [0, 0.55, 0, { thicknessNm: 240, ior: 2.1, amount: 1 }],
    [0.4, 0.5, 0.3, { thicknessNm: 307, ior: 1.72, amount: 0.63 }],
    [1, 0.6, 0.4, { thicknessNm: 425, ior: 1.4, amount: 1 }],
  ]) {
    for (const view of [1, 0.4]) {
      const eye = [Math.sqrt(1 - view * view), 0, view];
      const s = finish({ normal: z, coatNormal: z, geometric: z, eye, albedo: [1, 1, 1],
        iridescence, metal, alpha: rough * rough, coat, coatAlpha: 0.22 });
      let integral = 0, estimate = 0;
      // Solid angle quadrature is independent of the lobe selection and sample transformation.
      for (let j = 0; j < 160; j++) for (let i = 0; i < 128; i++) {
        const c = (j + 0.5) / 160;
        const r = Math.sqrt(1 - c * c), a = (i + 0.5) * Math.PI / 64;
        integral += response(s, [r * Math.cos(a), r * Math.sin(a), c])[0];
      }
      integral *= Math.PI * 2 / (160 * 128);
      for (let j = 0; j < 4; j++) for (let i = 0; i < 1024; i++) {
        sequence.begin(j, i);
        const direction = scatter(s, sequence.pair(4)[0], ...sequence.pair(3));
        const f = response(s, direction);
        if (f) estimate += f[0] / f[3];
      }
      estimate /= 4096;
      close(estimate, integral, 0.014);
      assert.ok(integral > 0.25 && integral <= 1.01);
    }
  }
});
