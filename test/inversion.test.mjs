import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import { develop } from '../docs/examples/sable-pass/blackwater-assets/print.mjs';
import { readSetup, setups } from '../docs/examples/sable-pass/inversion.mjs';
import { capture, replay } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';

const example = join(import.meta.dirname, '../docs/examples/sable-pass');
const object = (scene, id) => scene.objects.find(o => o.id === id);
const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));

test('Inversion assembles seven shots at 60 fps from a fresh storm take', async t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-inversion-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(example, root, { recursive: true, filter: path =>
    !['takes', 'build'].includes(basename(path)) && !/\.(mp4|jpg)$/.test(path) });

  const saved = capture(loadProject(root), 'TempestRun', 'takes/tempest.take', undefined, 'tempest-drive.json', { compact: true });
  assert.equal(saved.ticks, 383);
  const project = loadProject(root);
  assert.equal(replay(project, 'TempestRun', saved.replay).ticks, 383);

  assert.deepEqual(setups.flatMap(s => s.shots), [
    ['approach', 90], ['pursuit', 216], ['contact', 120], ['bead', 180],
    ['inversion', 150], ['storm-approach', 219], ['storm-exit', 141],
  ]);
  const edits = new Map();
  for (const { name, shots } of setups) {
    const { value, fps } = project.plan(project.target(name));
    assert.equal(core.show(fps), '60');
    const edit = core.timeline(value);
    edits.set(name, edit);
    assert.deepEqual(edit.shots.map(s => s.name), shots.map(([id]) => id));
    let frame = 0;
    for (const [i, [, count]] of shots.entries()) {
      assert.equal(core.compare(edit.shots[i].start, core.tickTime(frame, 60)), 0);
      frame += count;
      assert.equal(core.compare(edit.shots[i].end, core.tickTime(frame, 60)), 0);
    }
    assert.equal(core.compare(edit.duration, core.tickTime(frame, 60)), 0);
  }
  const sample = (name, frame) => edits.get(name).sample(core.tickTime(frame * 2, 120));

  await t.test('Contact tracks the rear hub through the spray', () => {
    const scene = sample('BlackwaterContact', 60);
    const hub = object(scene, 'bw-wheel-rr').position;
    assert.ok(distance(scene.view.target, hub) < 0.2);
    assert.ok(Math.abs(scene.view.lens.focus - distance(scene.view.eye, hub)) < 0.1);
    assert.ok(scene.objects.some(o => o.id.startsWith('droplet-') && o.scale > 0.1));
  });

  await t.test('The macro push keeps the refractive bead in focus', () => {
    const opening = sample('Bead', 0);
    const close = sample('Bead', 179);
    const bead = object(close, 'bead');
    const { glass } = bead.mesh[0].material;
    assert.equal(glass.ior, 1.333);
    assert.ok(glass.dispersion > 0 && glass.thickness > 0);
    assert.ok(distance(object(close, 'image').position, bead.position) < 0.01);
    assert.ok(opening.view.lens.focus > 6 * close.view.lens.focus);
    assert.ok(Math.abs(close.view.lens.focus - distance(close.view.eye, bead.position)) < 1e-6);
  });

  await t.test('The inverted camera unwinds through the bend', () => {
    const roll = frame => sample('BlackwaterRoll', frame).view.roll;
    assert.ok(roll(0) > 170);
    assert.ok(Math.abs(roll(48) - 60) < 10);
    assert.ok(Math.abs(roll(149)) < 5);
  });

  await t.test('The storm cuts cameras while both cars continue through the cut', () => {
    const before = sample('Tempest', 218);
    const half = sample('Tempest', 218.5);
    const after = sample('Tempest', 219);
    assert.deepEqual(half.view, before.view);
    assert.ok(distance(before.view.eye, after.view.eye) > 8);
    for (const id of ['tempest-lead', 'tempest-escort']) {
      const a = object(before, id).position;
      const b = object(after, id).position;
      assert.ok(distance(a, b) > 0.2 && distance(a, b) < 0.3);
      assert.ok(distance(object(half, id).position, a.map((v, i) => (v + b[i]) / 2)) < 1e-6);
    }
    for (const scene of [before, after]) {
      const beams = scene.light.lamps.filter(l => l.toward && l.strength > 0);
      assert.equal(beams.length, 4);
      for (const id of ['tempest-lead', 'tempest-escort']) {
        const car = object(scene, id);
        const pair = beams.filter(l => distance(l.at, car.position) < 2.5);
        assert.equal(pair.length, 2);
        assert.ok(distance(pair[0].at, pair[1].at) > 0.8);
      }
    }
    for (const [i, lamp] of before.light.lamps.entries()) {
      assert.ok(distance(lamp.at, after.light.lamps[i].at) > 0.2);
    }
  });
});

test('Inversion rejects missing samples, shuffled digests and changed pictures before use', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-inversion-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sequence = 'build/_frames/' + 'f'.repeat(24);
  const checkpoint = join(root, sequence, 'frame-000000.png');
  const manifest = join(root, 'build/film/test.json');
  mkdirSync(join(root, sequence), { recursive: true });
  mkdirSync(join(root, 'build/film'));
  const hash = data => createHash('sha256').update(data).digest('hex');
  const checksum = hash('picture');
  writeFileSync(checkpoint, 'picture');
  writeFileSync(checkpoint + '.sha256', checksum);
  const setup = { name: 'Test', shots: [['one', 1]], samples: 8 };
  const profile = { width: 1920, height: 1080, rate: '60', frames: 1, target: 'Test',
    sequence, renderer: { backend: 'webgl2' }, quality: { temporal: 8 }, frameDigest: hash(checksum) };
  writeFileSync(manifest, JSON.stringify({ profile }));
  assert.throws(() => readSetup(manifest, { ...setup, samples: 12 }), assert.AssertionError);
  const input = readSetup(manifest, setup);
  assert.equal(input.frame(0).toString(), 'picture');
  writeFileSync(checkpoint, 'changed');
  assert.throws(() => input.frame(0), /Changed Test picture 0/);
  writeFileSync(checkpoint + '.sha256', hash('changed'));
  assert.throws(() => readSetup(manifest, setup), /checkpoint order changed/);
});

test('The print curve for each shot preserves alpha, corner symmetry and neutral ramp order', () => {
  const ramp = Buffer.alloc(256 * 3 * 4);
  for (let y = 0; y < 3; y++) {
    for (let x = 0; x < 256; x++) ramp.set([x, x, x, 73], 4 * (256 * y + x));
  }
  for (const [name] of setups.flatMap(s => s.shots)) {
    const result = develop(Buffer.from(ramp), 256, 3, name);
    assert.ok(result.subarray(0, 1024).equals(result.subarray(2048)));
    for (let i = 3; i < result.length; i += 4) assert.equal(result[i], 73);
    // Evaluate separate uniform tiles at the image centre to exclude falloff.
    let prev = 0;
    for (let i = 0; i < 256; i++) {
      const [r, g, b] = develop(Uint8Array.of(i, i, i, 255), 1, 1, name);
      const luma = 54 * r + 183 * g + 19 * b;
      assert.ok(luma >= prev, name + ' at ' + i);
      prev = luma;
    }
  }
});
