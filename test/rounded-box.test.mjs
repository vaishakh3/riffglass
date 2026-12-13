import assert from 'node:assert/strict';
import test from 'node:test';
import validator from 'gltf-validator';
import { encodeGlb, graphics, meshBuffers } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';

function model(source) {
  const { declarations } = compile('main.rg', () => `const Prop = ${source}`);
  return core.createEvaluator(JSON.parse(JSON.stringify([...declarations]))).evaluate('main.rg#Prop');
}

test('rounded boxes, capsules and equal-radius spheres share welded edges and analytic normals', () => {
  for (const size of [[3, 2, 1], [1, 2, 1], [1, 1, 1]]) for (const radius of [0.1, 0.5]) for (const steps of [1, 3, 8]) {
    const [part] = model(`roundedBox(${size.join('m, ')}m, ${radius}m, ${steps})`);
    assert.deepEqual(part.size, size);
    assert.deepEqual(part.center, [0, 0, 0]);
    const keys = new Set();
    for (const [index, face] of graphics.faces(part).entries()) {
      for (const [i, point] of face.points.entries()) {
        const other = face.points.at(i - 1);
        const key = point + '/' + other;
        if (!keys.delete(other + '/' + point)) {
          assert.ok(!keys.has(key));
          keys.add(key);
        }
        const normal = face.normals[i];
        const distance = point.map((value, axis) => {
          const extent = size[axis] / 2 - radius;
          return value - Math.max(-extent, Math.min(extent, value));
        });
        assert.ok(Math.abs(Math.hypot(...distance) - radius) < 1e-10);
        for (const [axis, value] of distance.entries()) assert.ok(Math.abs(value - radius * normal[axis]) < 1e-10);
        assert.ok(face.normal.reduce((total, v, axis) => total + v * normal[axis], 0) > 0.65);
        assert.ok(part.uvs[index][i].every(v => v >= 0 && v <= 1));
      }
    }
    assert.equal(keys.size, 0);
  }
});

test('a polished, stretched and rotated prop keeps explicit normals and valid glTF', async () => {
  const mesh = model('roundedBox(1m, 2m, 0.9m, 0.13m, 6).scale(3, 0.5, 1).rotate(35deg, 10deg, 0deg).glass(0.9m)');
  assert.ok(mesh[0].normals);
  const report = await validator.validateBytes(new Uint8Array(encodeGlb(meshBuffers(mesh), 'Glass')));
  assert.equal(report.issues.numErrors, 0);
  assert.equal(report.issues.numWarnings, 0);
});

test('zero radius is a box and the evaluator diagnoses invalid radii or resolution', () => {
  assert.deepEqual(model('roundedBox(1m, 2m, 3m, 0m)'), model('box(1m, 2m, 3m)'));
  for (const args of ['0.51m', '-0.1m', '0.1m, 0', '0.1m, 9']) {
    assert.throws(() => model('roundedBox(1m, 2m, 3m, ' + args + ')'), { code: 'RG302' });
  }
});
