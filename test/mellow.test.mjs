import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { validateBytes } from 'gltf-validator';
import { checkSource, formatSource, openProject } from 'riffglass';
import { applyControlPatch } from '../src/control-value.mjs';
import { hash, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const source = readFileSync(new URL('../docs/examples/mellow.rg', import.meta.url), 'utf8');
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'mellow-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  writeFileSync(join(root, 'main.rg'), source);
  return root;
}
function model(root) {
  const project = loadProject(root);
  return project.plan(project.target('Model')).value;
}

test('Mellow exposes every control on a named part shared by the model and orbit', async t => {
  assert.deepEqual(checkSource(source), []);
  assert.equal(formatSource(source), source);
  const project = openProject(fixture(t));
  const { sheetRevision, rows } = project.partSheet('Model');
  assert.equal(rows.length, 18);
  assert.equal(project.controls('Model').length, rows.length);
  const mesh = project.mesh('Model');
  const keys = new Set(mesh.groups.map(g => g.part));
  assert.equal(keys.size, 140);
  assert.equal(mesh.groups.length, keys.size);
  assert.equal(mesh.groups.reduce((sum, g) => sum + g.indices.length, 0), 13000 * 3);
  for (const [key, , , , also] of rows) {
    assert.ok(keys.has(key));
    assert.deepEqual(also, ['Film']);
  }
  assert.equal(project.film('Film').frames, 144);
  for (const part of [['volume', 'diameter', '45mm'], ['fader', 'y', 'by', '+4cm'], ['cabinet', 'radius', '3mm']]) {
    assert.equal(project.proposeControl('Model', { part, sheetRevision }).status, 'declined');
  }
  for (const editable of [false, true]) {
    const { issues } = await validateBytes(project.modelGlb('Model', { editable }));
    assert.equal(issues.numErrors, 0);
    assert.equal(issues.numWarnings, 0);
  }
});

test('the four pictured edits change only their requested piece, in order', t => {
  const root = fixture(t), file = join(root, 'main.rg');
  let before = model(root), text = source;
  for (const [part, value] of [
    [['tone', 'diameter', '22mm'], 0.011],
    [['volume', 'diameter', '44mm'], 0.022],
    [['fader', 'y', 'by', '+24mm'], 0.105],
    [['cabinet', 'color', '#277880'], '#277880'],
  ]) {
    const project = openProject(root);
    const { sheetRevision } = project.partSheet('Model');
    const patch = project.proposeControl('Model', { sheetRevision, part });
    assert.equal(patch.status, 'proposed');
    assert.equal(patch.value, value);
    assert.equal(patch.expectedSha256, hash(text));
    assert.equal(readFileSync(file, 'utf8'), text);
    text = applyControlPatch(text, patch);
    writeFileSync(file, text);
    const after = model(root);
    const [key, field] = part;
    const selected = p => p.key === key;
    const others = p => !selected(p);
    assert.deepEqual(after.filter(others), before.filter(others));
    const a = before.find(selected), b = after.find(selected);
    if (field === 'diameter') {
      assert.deepEqual(b.center, a.center);
      assert.deepEqual(b.size, [2 * value, a.size[1], 2 * value]);
      assert.equal(b.color, a.color);
      assert.deepEqual(b.material, a.material);
    } else if (field === 'y') {
      assert.deepEqual(b, { ...a, center: [a.center[0], value, a.center[2]] });
    } else assert.deepEqual(b, { ...a, color: value });
    before = after;
  }
});
