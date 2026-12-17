import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { packSplats } from './gl.mjs';

function analytic() {
  // A depth tie at the centre, behind on the left, visible on the right.
  const splat = { id: 0, center: [1.5, 1.5], depth: 2, conic: [1, -.25, 1],
    slope: [-.125, .125], bounds: [0, 0, 3, 3], gain: .75 };
  return { schema: 'presenter.splats/1', frame: 0, camera: { width: 3, height: 3, near: .05, far: 50 },
    meshDepth: [[null, null, null], [2, 2, 2], [null, null, null]],
    splats: [splat], rgba: [[1, .5, .25, .8]] };
}

test('staging preserves original IDs at equal depths, validates records and enforces capacity', () => {
  const frame = analytic(), s = frame.splats[0];
  frame.splats = [{ ...s, id: 1 }, s, { ...s, id: 2, depth: 2 + 1e-9 }];
  frame.rgba.push([.4, .2, 1, .6], [.8, .8, .1, .2]);
  const buffer = new Float32Array(48);
  assert.deepEqual(packSplats(frame, buffer), { submitted: 3, projected: 3, quadPixels: 27, instanceBytes: 192 });
  assert.deepEqual([0, 1, 2].map(i => buffer[i * 16 + 13]), [.8, 1, .4].map(Math.fround));
  assert.deepEqual(frame.splats.map(p => p.id), [1, 0, 2]);
  assert.throws(() => packSplats(frame, buffer.subarray(1)), /capacity/);
  for (const [change, reason] of [[{ id: 1 }, /duplicate/], [{ depth: NaN }, /ellipse/],
    [{ gain: 1.1 }, /ellipse/], [{ bounds: [-1, 0, 3, 3] }, /bounds/], [{ slope: [0, Infinity] }, /ellipse/],
    [{ conic: [1, 1, 1] }, /conic/], [{ conic: [1, 1 - 1e-10, 1] }, /conic/]]) {
    frame.splats[1] = { ...s, ...change };
    assert.throws(() => packSplats(frame, buffer), reason);
  }
});

function references(python) {
  const source = 'import json; from splats.fixture import fixture; ' +
    'print(json.dumps([fixture(i) for i in (0, 1, 12)], allow_nan=False))';
  return JSON.parse(execFileSync(python, ['-B', '-c', source], { cwd: new URL('../', import.meta.url),
    maxBuffer: 2 ** 20, timeout: 180000, encoding: 'utf8' }));
}

test('instanced splats over view depth use linear source-over and deterministic seeking', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 600000,
}, async t => {
  const python = process.env.RIFFGLASS_SPLAT_PYTHON;
  const cases = python ? references(python) : [];
  if (!python) t.diagnostic('Set RIFFGLASS_SPLAT_PYTHON to compare the three 64×64 NumPy fixtures.');
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true, timeout: 180000,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-networking',
      '--disable-component-update', '--disable-dev-shm-usage', '--host-resolver-rules=MAP * ~NOTFOUND',
      ...(process.env.PRESENTER_LOW_MEMORY === '1' ? ['--single-process', '--no-zygote', '--in-process-gpu'] : [])] });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, viewport: { width: 64, height: 64 } });
  const url = 'data:text/javascript;base64,' + readFileSync(new URL('./gl.mjs', import.meta.url)).toString('base64');
  const result = await page.evaluate(async ({ url, simple, cases }) => {
    const { createSplatPass } = await import(url);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const gl = canvas.getContext('webgl2', { antialias: false, depth: false });
    const pass = createSplatPass(gl, { width: 3, height: 3, capacity: 2, precision: 'rgba8' });
    pass.render(simple);
    const first = pass.readback().pixels;
    const clear = simple.meshDepth.map(row => row.map(() => null));
    const cleared = pass.render({ ...simple, meshDepth: clear });
    const open = pass.readback().pixels;
    let rejected = false;
    try { pass.render({ ...simple, meshDepth: [...simple.meshDepth.slice(0, 2), [1, 1, -1]] }); }
    catch (e) { rejected = /positive mesh depth/.test(e.message); }
    const restored = pass.render(simple);
    const again = pass.readback().pixels;
    pass.render({ ...simple, splats: [] });
    const empty = pass.readback().pixels;
    pass.dispose();
    pass.dispose();

    const reports = [];
    if (cases.length) {
      for (const precision of ['auto', 'rgba16f', 'rgba8']) {
        const gpu = createSplatPass(gl, { width: 64, height: 64, capacity: 6, precision });
        const seen = new Map(), frames = [];
        for (const index of [0, 2, 1, 2, 0]) {
          const { pixels, stats, ...frame } = cases[index];
          if (seen.has(index)) frame.splats = frame.splats.slice().reverse();
          const upload = gpu.render(frame);
          const { pixels: got, ...transfer } = gpu.readback();
          const expected = pixels.flat(2);
          let max = 0, sum = 0;
          for (let i = 0; i < got.length; i++) {
            const delta = Math.abs(expected[i] - got[i]);
            max = Math.max(max, delta);
            sum += delta;
          }
          const previous = seen.get(index);
          const identical = !previous || new Uint32Array(got.buffer).every((word, i) => word === previous[i]);
          seen.set(index, new Uint32Array(got.buffer));
          frames.push({ ...upload, ...transfer, max, mean: sum / got.length, identical, cpuOccluded: stats.occluded });
        }
        reports.push({ ...gpu.info, frames });
        gpu.dispose();
      }
    }
    return { first: Array.from(first), open: Array.from(open), rejected, cleared, restored,
      repeat: again.every((x, i) => x === first[i]), empty: empty.every(x => !x), reports };
  }, { url, simple: analytic(), cases });
  const { first, open, rejected, cleared, restored, repeat, empty, reports } = result;
  assert.ok(rejected && repeat && empty);
  assert.equal(cleared.depthUploadBytes, 36);
  assert.equal(restored.depthUploadBytes, 36);
  assert.equal(first[15], 0);
  assert.equal(first[19], 0);
  assert.ok(first[23] > .35);
  const close = (a, b) => assert.ok(Math.abs(a - b) <= 1 / 255, a + ' vs ' + b);
  [.6, .3, .15, .6].forEach((v, i) => close(open[16 + i], v));
  close(first[3], .6 * Math.exp(-.75));
  close(first[11], .6 * Math.exp(-1.25));
  assert.equal(reports.length, python ? 3 : 0);
  if (python) assert.equal(reports[0].precision, 'rgba32f');
  for (const report of reports) {
    t.diagnostic(JSON.stringify({ browser: browser.version(), ...report }));
    const tolerance = { rgba32f: 2e-5, rgba16f: .003, rgba8: .016 }[report.precision];
    assert.deepEqual(report.frames.map(f => f.frame), [0, 12, 1, 12, 0]);
    for (const [i, f] of report.frames.entries()) {
      assert.ok(f.identical && f.cpuOccluded > 0);
      assert.ok(Number.isFinite(f.max) && f.max <= tolerance, report.precision + ' max error ' + f.max);
      assert.equal(f.reusedBytes, i ? report.gpuPayloadBytes : 0);
      assert.equal(f.depthUploadBytes, i ? 0 : 64 * 64 * 4);
      assert.equal(f.uploadedBytes, f.depthUploadBytes + f.projected * 64);
    }
  }
});
