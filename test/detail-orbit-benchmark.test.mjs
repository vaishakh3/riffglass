import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inspectFrame, score } from '../benchmarks/detail-orbit/run.mjs';

function fixture() {
  const spec = { id: 'shield', start: 0, width: 200, height: 200, part: 'buttons' };
  const piece = x => ({ kind: 'box', center: [x, 0, 0], size: [0.25, 0.2, 0.2], key: 'buttons' });
  const mesh = [piece(-0.25), piece(0.25), { ...piece(0), key: 'shield', size: [1, 1, 0.1], center: [0, 0, 0.5] }];
  const angle = Math.PI / 30, s = Math.sin(angle), c = Math.cos(angle);
  const view = { mode: 'orthographic', eye: [0, s, c], target: [0, 0, 0], size: 1 };
  const scene = { view, light: 'day', objects: [{ id: 'product', mesh: structuredClone(mesh), position: [0, 0, 0], yaw: 0, scale: 1 }] };
  const radius = (s + c) * 0.1;
  const sample = { frame: 0, flags: ['blocked'], close: 0, subject: {
    visible: 0, potential: 10, coverage: 0, blockers: [{ object: 'product', part: 'shield', count: 10 }],
    extent: { rect: [0.125, 0.5 - radius, 0.875, 0.5 + radius], depth: [1 - radius, 1 + radius], outside: [] },
  } };
  return { mesh, scene, spec, sample, check: () => inspectFrame(spec, mesh, 'day', scene, sample, 0, true) };
}

test('both pieces count toward the bounds, the opaque sibling must intercept every hit', () => {
  const { check, sample, spec } = fixture();
  assert.deepEqual(check().failed, []);
  assert.equal(check().bounds.border, 0.125);
  sample.subject.extent.rect[2] = 0.375;
  assert.deepEqual(check().failed, ['fit']);
  sample.subject.extent.rect[2] = 0.875;
  sample.subject.blockers[0].part = 'other';
  assert.deepEqual(check().failed, ['visibility']);
  sample.subject.blockers[0].count--;
  assert.ok(check().failed.includes('rays'));
  spec.part = 'button';
  assert.ok(check().failed.includes('subject'));
});

test('geometry, clipping and eye clearance fail independently of the SDK flags', () => {
  const { scene, check, mesh, sample } = fixture();
  scene.objects[0].mesh.pop();
  assert.deepEqual(check().failed, ['asset']);
  scene.objects[0].mesh = mesh;
  sample.close = 1;
  assert.deepEqual(check().failed, ['clearance']);
  sample.close = 0;
  scene.view.size = 0.98;
  assert.deepEqual(check().failed, ['fit']);
  scene.view.size = 1;
  scene.view.eye = scene.view.eye.map(x => x * 0.5);
  assert.equal(check().boxDistance, 0);
  assert.ok(check().failed.includes('clearance'));
});

test('a large outlier, changed GLB, missing frame or flat visible count cannot rescue a detail shot', () => {
  const rows = (areas, visible) => areas.map((area, frame) => ({ frame, bounds: { area }, subject: { visible }, failed: [] }));
  const pair = { id: 'real', before: 'a', after: 'a', whole: rows([0.1, 0.1, 0.1, 0.3], 2), detail: rows([0.1, 0.2, 0.2, 0.8], 3) };
  assert.equal(score(pair).pass, true);
  assert.equal(score({ ...pair, after: 'b' }).pass, false);
  assert.equal(score({ ...pair, detail: pair.detail.slice(1) }).pass, false);
  assert.equal(score({ ...pair, detail: rows([0.3, 0.3, 0.3, 0.3], 2) }).pass, false);
  pair.detail[1].bounds.area = 0.1;
  assert.equal(score(pair).pass, false);
});

test('the first registered detail comparison keeps all three cases and four pairs each', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url));
  const digest = path => createHash('sha256').update(read(path)).digest('hex');
  const dir = 'docs/release/agent-proof/detail-orbit/';
  const path = dir + 'results.json';
  assert.equal(digest(path), '2e98de974ec782bdbf9be49b50bbd8c41689d3787ac5138deb6855dbb41d09a9');
  const report = JSON.parse(read(path));
  assert.equal(report.pass, true);
  assert.equal(report.candidate, 'a78405059bce15fc4b90c670e127357a7a43ad85');
  assert.deepEqual(report.cases.map(row => row.id), ['waymark', 'radio', 'shield']);
  for (const row of report.cases) {
    assert.deepEqual(score(row), row.summary);
    assert.equal(row.summary.pass, true);
    assert.equal(Buffer.byteLength(row.calls.detail) - Buffer.byteLength(row.calls.whole), row.calls.extraBytes);
    for (const sample of [...row.whole, ...row.detail]) {
      assert.ok(sample.bounds.border >= report.margin - 1e-12);
      assert.ok(sample.boxDistance >= report.clearance);
      assert.equal(sample.close, 0);
      if (row.id === 'shield') {
        assert.equal(sample.subject.visible, 0);
        assert.deepEqual(sample.subject.blockers, [{ object: 'product', part: 'shield', count: sample.subject.potential }]);
      }
    }
    if (row.id !== 'shield') {
      const image = read(dir + row.id + '.png');
      assert.equal(image.readUInt32BE(16), row.width * 4 + 9);
      assert.equal(image.readUInt32BE(20), row.height * 2 + 3);
    }
  }
});
