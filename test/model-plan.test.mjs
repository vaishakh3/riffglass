import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, symlinkSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkSource, composeModel, formatSource, openProject } from 'riffglass';
import { initializeProject } from '../src/templates.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { core, hash, loadProject } from '../src/project.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const radio = JSON.parse(readFileSync(new URL('../docs/examples/radio.json', import.meta.url)));
const ball = { id: 'ball', shape: 'sphere', size: [0.3], at: [0, 0, 0], color: '#fedcb3' };
function rootFor(t) {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-plan-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('model plan creates formatted source with stable part keys and ordinary editable controls', t => {
  const root = rootFor(t);
  initializeProject(root, 'asset');
  const src = composeModel(radio), file = join(root, 'main.rg');
  assert.equal(composeModel(structuredClone(radio)), src);
  assert.equal(formatSource(src), src);
  assert.deepEqual(checkSource(src), []);
  writeFileSync(file, src);
  const parts = openProject(root).mesh('Model');
  const keys = radio.parts.map(p => p.id);
  assert.deepEqual(parts.groups.map(p => p.part).sort(), keys.slice().sort());
  const service = projectService(root);
  const controls = service.inspect('Film').controls;
  assert.equal(controls.length, keys.length + 4);
  const one = key => controls.find(c => c.label === key);
  const body = one('color_body'), duration = one('duration');
  const patch = { target: 'Film', id: body.id, value: '#136c75', expectedSha256: body.sha256 };
  const trial = service.editControl({ ...patch, frame: 4, apply: false });
  assert.equal(readFileSync(file, 'utf8'), src);
  assert.equal(trial.bytes.readUInt32BE(0), 0x89504e47);
  const result = service.editControl({ ...patch, apply: true });
  assert.equal(result.details.applied, true);
  const updated = readFileSync(file, 'utf8');
  assert.equal(updated, src.replace('#ac3d2f', patch.value));
  assert.equal(composeModel({ ...radio, parts: radio.parts.map(p => p.id === 'body' ? { ...p, color: patch.value } : p) }), updated);
  assert.throws(() => service.editControl({ ...patch, apply: true }), e => e.code === 'RG411');
  const changed = openProject(root).mesh('Model');
  assert.deepEqual(changed.positions, parts.positions);
  assert.deepEqual(changed.normals, parts.normals);
  assert.equal(changed.groups.find(p => p.part === 'body').color, patch.value);
  assert.deepEqual(changed.groups.filter(p => p.part !== 'body'), parts.groups.filter(p => p.part !== 'body'));
  const binary = () => hash(readFileSync(join(root, openProject(root).build('Model').output)));
  const before = binary();
  service.editControl({ target: 'Film', id: duration.id, value: 4.5, expectedSha256: hash(updated), apply: true });
  assert.equal(binary(), before);
  const p = loadProject(root);
  assert.equal(core.show(core.timeline(p.plan(p.target('Film')).value).duration), '9/2');
});

test('all plan shapes and units lower to ordinary code without scientific notation', t => {
  const parts = Object.entries({ box: [1, 1, 1], roundedBox: [2, 1, 2, 0.25],
    sphere: [0.001], cylinder: [0.001, 0.001], cone: [0.5, 1], torus: [0.35, 0.02] })
    .map(([shape, size], i) => ({ ...ball, id: 'p' + i, shape, size, at: [0, -1e-6, 0], metallic: 1e-6, roughness: 0.5 }));
  const src = composeModel({ parts, duration: 1.125, fps: 32, yaw: -540, aspect: 0.5625, padding: 0, elevation: -16 });
  assert.ok(src.includes('-0.000001m'));
  const root = rootFor(t);
  initializeProject(root, 'asset');
  writeFileSync(join(root, 'main.rg'), src);
  const p = loadProject(root);
  const { value, fps } = p.plan(p.target('Film'));
  const timeline = core.timeline(value);
  const mid = timeline.sample(core.frameTime(18, fps));
  assert.equal(mid.objects[0].yaw, 90);
  assert.equal(mid.objects[0].mesh.length, 6);
  assert.ok(mid.view.eye[1] < mid.view.target[1]);
  assert.equal(core.show(timeline.duration), '9/8');
  assert.ok(mid.objects[0].mesh.every(p => p.material.metallic === 1e-6));
});

test('out-of-contract data, hidden fields, paths, source fragments and nonfinite values are refused', () => {
  const invalid = (plan, path) => assert.throws(() => composeModel(plan),
    e => e.code === 'RG446' && e.context?.parameter === path);
  for (const [field, value, expected = field] of [
    ['id', 'end"\nuse "bad.rg"'], ['id', 'a\n'], ['shape', 'constructor'], ['shape', '__proto__'],
    ['color', '#000000")'], ['at', [0,1]], ['size', [0]], ['size', [-1]], ['size', [NaN]],
    ['at', [0, 0, Infinity], 'at[2]'], ['rotate', [120, 0, 361], 'rotate[2]'], ['size', [1.21e-6]],
    ['roughness', null], ['metallic', 2], ['color', 'grey']]) {
    const key = field === 'size' ? 'size[0]' : expected;
    invalid({ parts: [{ ...ball, [field]: value }] }, 'parts[0].' + key);
  }
  invalid({ parts: [{ ...ball, shape: 'roundedBox', size: [1,1,1,0.501] }] }, 'parts[0].size[3]');
  invalid({ parts: [{ ...ball, shape: 'torus', size: [1,1] }] }, 'parts[0].size[1]');
  invalid({ parts: [{ ...ball, shape: 'cone', size: [0.001, 0.001] }] }, 'parts[0].size');
  invalid({ parts: [ball, ball] }, 'parts[1].id');
  invalid({ parts: new Array(1) }, 'parts[0]');
  invalid({ parts: [] }, 'parts');
  invalid({ parts: new Array(25).fill(ball) }, 'parts');
  invalid({ parts: [ball], duration: 0.01 }, 'duration');
  invalid({ parts: [ball], fps: 23.976 }, 'fps');
  invalid({ parts: [ball], file: '../asset.glb' }, 'plan');
  invalid(Object.create({ parts: [ball] }), 'plan');
  invalid(JSON.parse('{"__proto__":{}}'), 'plan');
});

test('compose prints source with no project, reads bounded local inputs or stdin, and never writes', t => {
  const root = rootFor(t);
  const plan = { parts: [ball] };
  const run = (path, input) => spawnSync(process.execPath, [cli, 'compose', path, '--json'], { cwd: root, encoding: 'utf8', input });
  writeFileSync(join(root, 'one.json'), JSON.stringify(plan));
  const read = result => {
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).source, composeModel(plan));
  };
  read(run('one.json'));
  read(run('-', JSON.stringify(plan)));
  assert.deepEqual(readdirSync(root), ['one.json']);
  const fail = (result, code) => {
    assert.equal(result.status, 1, result.stderr);
    assert.equal(JSON.parse(result.stderr).code, code);
    assert.equal(result.stdout, '');
  };
  fail(run('-', '[]'), 'RG446');
  fail(run('-', '['), 'RG403');
  fail(run('-', ' '.repeat(32769)), 'RG446');
  fail(run('../one.json'), 'RG401');
  if (process.platform !== 'win32') {
    symlinkSync(cli, join(root, 'outside.json'));
    fail(run('outside.json'), 'RG401');
  }
});
