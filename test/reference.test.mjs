import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { builtins, methods } from '../src/builtins.mjs';
import { framePng } from '../src/artifacts.mjs';
import { compactReference, quickGuide, referenceText } from '../src/reference.mjs';
import { initializeProject } from '../src/templates.mjs';
import { core, hash, loadProject } from '../src/project.mjs';

test('one-scene guide resolves both exports and makes a full turn', t => {
  const { guide } = compactReference();
  assert.equal(guide, quickGuide());
  assert.ok(Buffer.byteLength(guide) <= 2400);
  const code = /```riffglass\r?\n([^`]+)```/.exec(guide)[1];
  const root = mkdtempSync(join(tmpdir(), 'riffglass-guide-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), code);
  const project = loadProject(root);
  const rotor = project.plan(project.target('Rotor')).value;
  const { value, fps } = project.plan(project.target('Spin'));
  const film = core.timeline(value);
  assert.equal(core.show(fps), '24');
  assert.equal(core.show(film.duration), '3');
  const images = new Set();
  for (const frame of [0, 18, 36, 54, 71]) {
    const scene = film.sample(core.frameTime(frame, fps));
    const part = scene.objects.find(obj => obj.id === 'blade');
    assert.deepEqual(part.mesh, rotor);
    assert.ok(Math.abs((part.yaw - 5 * frame + 360) % 360) < 1e-6);
    images.add(hash(framePng(scene, 176, 104)));
  }
  assert.equal(images.size, 5);
});

test('short reference covers every registered function and method with its current types and parameter order', () => {
  const check = (name, fn) => {
    const found = compactReference(name);
    assert.equal(found.matches, 1, name);
    const [line] = found.signatures;
    assert.ok(line.startsWith(name + '('));
    assert.ok(line.endsWith(')->' + fn.result));
    let pos = 0;
    for (const { name, annotation } of fn.params) {
      const next = line.indexOf(name + ':' + annotation, pos);
      assert.ok(next >= pos, line);
      pos = next + 1;
    }
  };
  for (const [name, fn] of Object.entries(builtins)) check(name, fn);
  for (const [type, group] of Object.entries(methods)) {
    for (const [name, fn] of Object.entries(group)) check(type + '.' + name, fn);
  }
  const { signatures } = compactReference('poseKey object3d Node3D.motion poseKey');
  assert.equal(signatures.length, 3);
  for (const topic of ['camera', 'motion', 'film']) {
    assert.ok(compactReference(topic).signatures.includes('Clip.moveView(from:View3D,to:View3D,easing:String="inOut")->Clip'));
  }
  assert.match(signatures[0], /^poseKey\(time:Time,at:Point3,yaw:Angle=0deg/);
  assert.ok(signatures[2].includes('rotation:String="shortest"'));
  assert.ok(!referenceText(compactReference('withFog')).includes('null'));
  assert.match(referenceText(compactReference('textMesh')), /requires input/);
  assert.match(referenceText(compactReference('wallClock')), /prohibited/);
  assert.match(referenceText(compactReference('soundFile')), /requires sound/);
});

test('search honors page bounds, unknown symbols, method qualification and literal queries', () => {
  const miss = compactReference('cylidner');
  assert.ok(miss.suggestions.includes('cylinder'));
  assert.ok(referenceText(miss).includes('geometry'));
  for (const topic of miss.topics) assert.ok(compactReference(topic).signatures.length);
  const seen = [];
  let offset = 0;
  while (true) {
    const page = compactReference('mesh', offset);
    assert.ok(Buffer.byteLength(JSON.stringify(page)) < 2700);
    seen.push(...page.signatures);
    if (!page.nextOffset) break;
    assert.ok(offset < page.nextOffset);
    offset = page.nextOffset;
  }
  assert.equal(seen.length, new Set(seen).size);
  assert.equal(seen.length, compactReference('mesh').matches);
  assert.equal(seen.length, Object.keys(methods.Mesh).length);
  assert.equal(compactReference('Scene3D').matches, Object.keys(methods.Scene3D).length);
  assert.equal(compactReference('scene3d').matches, 1);
  assert.ok(compactReference('withLamp').matches >= 2);
  for (const q of ['__proto__', 'constructor', '***', '🧶']) assert.equal(compactReference(q).matches, 0);
  for (const args of [['x'.repeat(201)], ['x', -1], ['x', 0.1], ['x', 1001]]) {
    assert.throws(() => compactReference(...args), { code: 'RG401' });
  }
});

test('terminal reference works with no project and rejects nonsensical offsets', () => {
  const cli = join(import.meta.dirname, '../bin/riffglass.mjs');
  const run = (...args) => spawnSync(process.execPath, [cli, ...args, '--json'], { encoding: 'utf8', cwd: tmpdir() });
  const result = run('reference', 'mesh', '--offset', '16');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), compactReference('mesh', 16));
  for (const args of [['check', '--offset', '1'], ['reference', '--offset', '2'], ['reference', 'mesh', '--offset', '-1']]) {
    assert.notEqual(run(...args).status, 0);
  }
});
