import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import validator from 'gltf-validator';
import { openProject } from 'riffglass';
import { build } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';

const example = join(import.meta.dirname, '../docs/examples/sable-pass');

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-sable-pass-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const file of readdirSync(example).filter(file => /\.(?:rg|json)$/.test(file))) {
    copyFileSync(join(example, file), join(root, file));
  }
  return root;
}

test('Sable Pass preserves its moving car across the cut and renders reproducibly after a seek', t => {
  const root = workspace(t);
  const project = loadProject(root);
  const edit = core.timeline(project.plan(project.target('SablePass')).value);
  const at = seconds => edit.sample(core.decimal(seconds));
  const car = shot => shot.objects.find(object => object.id === 'car');
  assert.deepEqual(edit.shots.map(({ name, start, end }) => [name, core.show(start), core.show(end)]), [
    ['lead', '0', '5/2'], ['tail', '5/2', '6'],
  ]);
  const before = at(2.499);
  const cut = at(2.5);
  assert.ok(Math.abs(car(before).position[2] - car(cut).position[2]) < 0.02);
  assert.ok(Math.abs(before.view.eye[2] - cut.view.eye[2]) > 6);
  assert.ok(cut.objects.some(object => object.id === 'puddle' && object.mesh[0].mirror.planar));
  assert.ok(cut.objects.some(object => object.id.startsWith('tire-spray-')));
  assert.ok(cut.objects.filter(object => object.id.startsWith('spruce-')).length > 200);

  const film = openProject(root).film('SablePass');
  assert.equal(film.frames, 144);
  const lead = film.framePng(28, 160, 90);
  const tail = film.framePng(88, 160, 90);
  assert.notDeepEqual(lead, tail);
  assert.deepEqual(film.framePng(28, 160, 90), lead);
});

test('the Sable coupe exports as a valid standalone asset with its editable mesh parts', async t => {
  const root = workspace(t);
  const project = loadProject(root);
  const result = build(project, project.target('SableCar'));
  const bytes = readFileSync(join(root, result.output));
  const gltf = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString());
  const parts = gltf.meshes.flatMap(mesh => mesh.primitives.map(item => item.extras?.riffglassPart));
  assert.ok(parts.includes('body'));
  assert.ok(parts.includes('roof'));
  assert.ok(parts.includes('ducktail'));
  const { issues, info } = await validator.validateBytes(new Uint8Array(bytes));
  assert.equal(issues.numErrors, 0);
  assert.equal(issues.numWarnings, 0);
  assert.ok(info.totalTriangleCount > 10_000);
});

test('one tire control revision reaches the standalone mesh, playable stage and film', t => {
  const root = workspace(t);
  const source = join(root, 'car.rg');
  const original = readFileSync(source, 'utf8');

  function sample() {
    const project = openProject(root);
    const game = project.game('SableTrial').start();
    for (let i = 0; i < 16; i++) game.step(['up']);
    return {
      glb: project.modelGlb('SableCar'),
      play: game.framePng(320, 180),
      film: project.film('SablePass').framePng(28, 320, 180),
      state: game.snapshot().state,
    };
  }

  const before = sample();
  assert.ok(original.includes('control(0.335m'));
  writeFileSync(source, original.replace('control(0.335m', 'control(0.38m'));
  const after = sample();
  assert.notDeepEqual(after.glb, before.glb);
  assert.notDeepEqual(after.play, before.play);
  assert.notDeepEqual(after.film, before.film);
  assert.deepEqual(after.state, before.state);
});
