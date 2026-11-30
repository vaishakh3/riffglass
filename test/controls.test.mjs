import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compile } from '../src/compiler.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { initializeProject } from '../src/templates.mjs';

test('checks authored control kinds, bounds, and matching units at their source', () => {
  const code = `
    const tilt: Angle = control(-15deg, min = -90deg, max = 90deg, step = 1deg)
    const message: String = control("Cue", label = "Title")
    const closed: Bool = control(false, description = "Start unlocked")
    const hold: Time = control(300ms, min = 100ms, max = 800ms, step = 10ms)
  `;
  const graph = source => compile('controls.rg', () => source).declarations;
  const control = name => graph(code).get('controls.rg#' + name).control;
  assert.deepEqual([control('tilt').value, control('tilt').unit, control('tilt').location.length], [-15, 'deg', 6]);
  assert.equal(control('message').label, 'Title');
  assert.equal(control('closed').value, false);
  assert.deepEqual([control('hold').value, control('hold').unit], [300, 'ms']);
  for (const edited of [
    code.replace('min = 100ms', 'min = 0.1s'),
    code.replace('step = 1deg', 'step = 0deg'),
    code.replace('control(-15deg', 'control(-115deg'),
    code.replace('control(false', 'control(1 == 1'),
    code.replace('const tilt: Angle', 'const tilt'),
  ]) assert.throws(() => graph(edited), error => error.code === 'RG429' && error.location.file === 'controls.rg');
});

test('previews the changed shot, replaces one literal and rejects a stale revision', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-controls-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  const source = join(root, 'main.rg');
  const base = readFileSync(source, 'utf8').replace('5.3m, min', '5.30m, min')
    .replace('step = 0.1m,', 'step = 0.1m, // camera bounds').replaceAll('\n', '\r\n');
  writeFileSync(source, base);
  const studio = projectService(root);
  const target = 'SignalBroadcast';
  const { controls: [control], fingerprint } = studio.inspect(target);
  assert.equal(studio.inspect('DockingBay').controls, undefined);
  assert.deepEqual([control.value, control.min, control.max, control.step, control.type], [5.3, 3, 8, 0.1, 'Length']);
  const input = { target, id: control.id, expectedSha256: control.sha256, value: 6.4, fingerprint };
  const edited = base.replace('5.30m, min', '6.4m, min');
  const preview = studio.editControl({ ...input, frame: 120 });
  assert.equal(preview.details.applied, false);
  assert.deepEqual([preview.details.patch.before, preview.details.patch.after, preview.details.picture.frame], ['5.30m', '6.4m', 120]);
  assert.notDeepEqual(preview.bytes, studio.frame(target, 120, 480, 270).bytes);
  assert.equal(readFileSync(source, 'utf8'), base);
  assert.throws(() => studio.editControl({ ...input, value: 8.01 }), { code: 'RG429' });
  assert.throws(() => studio.editControl({ ...input, value: '6.4' }), { code: 'RG429' });
  assert.throws(() => studio.editControl({ ...input, id: 'main.rg#near' }), { code: 'RG429' });
  const concurrent = base + '// New disk revision\r\n';
  writeFileSync(source, concurrent);
  assert.throws(() => studio.editControl({ ...input, apply: true }), { code: 'RG411' });
  assert.equal(readFileSync(source, 'utf8'), concurrent);
  writeFileSync(source, base);
  const applied = studio.editControl({ ...input, apply: true });
  assert.equal(applied.details.applied, true);
  assert.equal(readFileSync(source, 'utf8'), edited);
  assert.deepEqual(preview.bytes, studio.frame(target, 120, 480, 270).bytes);
  assert.throws(() => studio.editControl({ ...input, apply: true }), { code: 'RG426' });
  assert.throws(() => studio.editControl({ ...input, fingerprint: undefined, apply: true }), { code: 'RG411' });
});
