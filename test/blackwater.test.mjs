import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { graphics } from '../src/artifacts.mjs';
import { core, loadProject } from '../src/project.mjs';
import { rayScene } from '../src/ray-scene.mjs';

const example = join(import.meta.dirname, '../docs/examples/sable-pass');

test('Blackwater pursuit keeps nominal tire contact against the rendered road', t => {
  const project = loadProject(example);
  const edit = core.timeline(project.plan(project.target('BlackwaterPursuit')).value);
  const sample = frame => edit.sample(core.tickTime(frame, 24));
  const land = sample(0).objects.filter(object => object.id.startsWith('bw-ground-'));
  const road = rayScene(land, part => graphics.faces(part, true), new WeakMap(), false);
  const nominalRadius = 0.335;
  const gaps = [];
  assert.equal(core.show(edit.duration), '29/8');

  for (let frame = 0; frame < 87; frame++) {
    const wheels = sample(frame).objects.filter(object => object.id.startsWith('bw-wheel-'));
    assert.equal(wheels.length, 4);
    for (const { id, position: [x, y, z] } of wheels) {
      const depth = road.cast([x, 5, z], [0, -1, 0], 0, 8, {});
      const gap = y - nominalRadius - (5 - depth);
      assert.ok(Math.abs(gap) < 0.015, `Frame ${frame} ${id} has a nominal contact gap of ${gap}m`);
      gaps.push(Math.abs(gap));
    }
  }

  const mean = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
  assert.ok(mean < 0.002);
  t.diagnostic(`Mean absolute contact error ${(mean * 1000).toFixed(2)}mm over ${gaps.length} samples`);
});
